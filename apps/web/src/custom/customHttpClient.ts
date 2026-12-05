import { createCustomHttpClient, CustomHttpError } from "@t3tools/client-runtime/custom-http";
import {
  DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type PreparedHttpAuthorization,
} from "@t3tools/client-runtime/connection";
import { prepareEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { EnvironmentId } from "@t3tools/contracts";
export { CustomHttpError };

import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";
import type { HttpMethod } from "effect/http";
import { connectionAtomRuntime } from "../connection/runtime";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { readPreparedConnection } from "../state/session";

export interface WebCustomApiTarget {
  readonly environmentId: EnvironmentId | null;
  readonly httpBaseUrl: string | null;
  readonly connection: PreparedConnection | null;
  readonly httpAuthorization: PreparedHttpAuthorization | null;
  readonly isPrimaryTarget: boolean;
}

export type WebCustomAuthKind = "bearer" | "dpop" | "desktop-bearer" | "cookie";

export interface WebCustomAuthHeadersResult {
  readonly headers: Record<string, string>;
  readonly credentials: RequestCredentials;
  readonly authKind: WebCustomAuthKind;
}

export interface DpopProofInput {
  readonly method: string;
  readonly url: string;
  readonly accessToken: string;
}

export interface ResolveWebCustomApiTargetOptions {
  readonly readPrimaryEnvId?: (() => EnvironmentId | null) | undefined;
  readonly readConnection?:
    | ((environmentId: EnvironmentId) => PreparedConnection | null)
    | undefined;
}

export interface BuildWebCustomAuthHeadersOptions {
  readonly extraHeaders?: HeadersInit | undefined;
  readonly fallbackOrigin?: string | undefined;
  readonly createDpopProof?: ((input: DpopProofInput) => Promise<string | null>) | undefined;
  readonly readDesktopBearerToken?: (() => Promise<string | null>) | undefined;
  readonly hasDesktopBridge?: boolean | undefined;
}

export interface FetchWebCustomApiOptions extends Omit<
  RequestInit,
  "headers" | "credentials" | "method"
> {
  readonly method?: string | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly target?: WebCustomApiTarget | undefined;
  readonly headers?: HeadersInit | undefined;
  readonly fallbackOrigin?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
  readonly throwOnHttpError?: boolean | undefined;
  readonly retryOnUnauthorized?: boolean | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly createDpopProof?: BuildWebCustomAuthHeadersOptions["createDpopProof"];
  readonly readDesktopBearerToken?: BuildWebCustomAuthHeadersOptions["readDesktopBearerToken"];
  readonly hasDesktopBridge?: boolean | undefined;
  readonly readPrimaryEnvId?: ResolveWebCustomApiTargetOptions["readPrimaryEnvId"];
  readonly readConnection?: ResolveWebCustomApiTargetOptions["readConnection"];
  readonly refreshDpopTarget?:
    | ((
        target: WebCustomApiTarget,
        rejectedAccessToken?: string,
      ) => Promise<WebCustomApiTarget | null>)
    | undefined;
}

function readFallbackOrigin(): string {
  if (typeof window !== "undefined" && window.location?.href) {
    return window.location.href;
  }
  return "http://127.0.0.1";
}

export function buildWebCustomApiUrl(
  path: string,
  httpBaseUrl?: string | null,
  fallbackOrigin: string = readFallbackOrigin(),
): string {
  const trimmedBase = httpBaseUrl?.trim();
  if (!trimmedBase) return path;
  try {
    return new URL(path, new URL(trimmedBase, fallbackOrigin)).toString();
  } catch {
    return path;
  }
}

export function resolveWebCustomApiTarget(
  environmentId?: EnvironmentId | null,
  options?: ResolveWebCustomApiTargetOptions,
): WebCustomApiTarget {
  const readPrimary = options?.readPrimaryEnvId ?? readPrimaryEnvironmentId;
  const readConn = options?.readConnection ?? readPreparedConnection;
  const primaryEnvironmentId = readPrimary();
  const resolvedEnvironmentId = environmentId ?? primaryEnvironmentId;
  const connection = resolvedEnvironmentId ? readConn(resolvedEnvironmentId) : null;
  const isPrimaryTarget =
    connection !== null
      ? connection.target._tag === "PrimaryConnectionTarget"
      : environmentId == null ||
        (primaryEnvironmentId !== null && environmentId === primaryEnvironmentId);

  return {
    environmentId: resolvedEnvironmentId,
    httpBaseUrl: connection?.httpBaseUrl ?? null,
    connection,
    httpAuthorization: connection?.httpAuthorization ?? null,
    isPrimaryTarget,
  };
}

function normalizeMethod(method = "GET"): HttpMethod.HttpMethod {
  const normalized = method.trim().toUpperCase() || "GET";
  switch (normalized) {
    case "GET":
    case "POST":
    case "PUT":
    case "DELETE":
    case "PATCH":
    case "HEAD":
    case "OPTIONS":
    case "TRACE":
      return normalized;
    default:
      throw new CustomHttpError({ message: "Unsupported custom HTTP method" });
  }
}

function headerRecord(headers: Headers, extra?: HeadersInit) {
  const originalNames = new Map<string, string>();
  if (extra && !Array.isArray(extra) && !(extra instanceof Headers)) {
    for (const key of Object.keys(extra)) originalNames.set(key.toLowerCase(), key);
  }
  originalNames.set("authorization", "Authorization");
  originalNames.set("dpop", "DPoP");
  return Object.fromEntries(
    Array.from(headers, ([key, value]) => [originalNames.get(key) ?? key, value]),
  );
}

function webClient(
  target: WebCustomApiTarget,
  options: FetchWebCustomApiOptions,
  fetchImpl?: typeof fetch,
) {
  const fallback = new URL(options.fallbackOrigin ?? readFallbackOrigin());
  const base = new URL(target.httpBaseUrl?.trim() || fallback.origin, fallback).href;
  const environmentId = target.environmentId ?? EnvironmentId.make("primary");
  const prepared = {
    httpBaseUrl: base,
    environmentId,
    httpAuthorization: target.httpAuthorization,
    target:
      target.connection?.target ??
      new PrimaryConnectionTarget({
        environmentId,
        label: environmentId,
        httpBaseUrl: base,
        wsBaseUrl: base.replace(/^http/u, "ws"),
      }),
  };
  const desktop =
    target.isPrimaryTarget &&
    target.httpAuthorization === null &&
    (options.hasDesktopBridge ??
      (typeof window !== "undefined" && window.desktopBridge !== undefined));
  const prepare: NonNullable<Parameters<typeof createCustomHttpClient>[2]> = (input) => {
    if (desktop) {
      return Effect.promise(async () => {
        const readToken = options.readDesktopBearerToken ?? readDesktopPrimaryBearerToken;
        const token = await readToken().catch(() => null);
        return {
          url: input.url(base),
          headers: token ? { authorization: `Bearer ${token}` } : {},
          authorization: token ? { _tag: "Bearer" as const, token } : null,
        };
      });
    }
    const { createDpopProof, refreshDpopTarget } = options;
    if (target.httpAuthorization?._tag !== "Dpop" || (!createDpopProof && !refreshDpopTarget)) {
      return prepareEnvironmentHttpRequest(input);
    }
    return Effect.gen(function* () {
      let current = target;
      const auth = target.httpAuthorization;
      if (
        auth?._tag === "Dpop" &&
        refreshDpopTarget &&
        options.retryOnUnauthorized !== false &&
        (input.rejectedAccessToken ||
          auth.expiresAtEpochMs <=
            (options.nowMs ?? Date.now)() + DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS)
      ) {
        const next = yield* Effect.promise(() =>
          refreshDpopTarget(target, input.rejectedAccessToken).catch(() => null),
        );
        if (
          input.rejectedAccessToken &&
          (!next ||
            (next.httpAuthorization?._tag === "Dpop" &&
              next.httpAuthorization.accessToken === input.rejectedAccessToken))
        ) {
          return yield* Effect.die(new CustomHttpError({ message: "Credential was not renewed" }));
        }
        current = next ?? target;
      } else if (input.rejectedAccessToken) {
        return yield* Effect.die(new CustomHttpError({ message: "Credential was not renewed" }));
      }
      const authorization = current.httpAuthorization;
      if (!createDpopProof || authorization?._tag !== "Dpop") {
        return yield* prepareEnvironmentHttpRequest({
          ...input,
          prepared: {
            ...prepared,
            httpAuthorization: authorization,
            httpBaseUrl: current.httpBaseUrl ?? base,
          },
        });
      }
      const url = input.url(current.httpBaseUrl ?? base);
      const proof = yield* Effect.promise(() =>
        createDpopProof({
          method: input.method,
          url,
          accessToken: authorization.accessToken,
        }).catch(() => null),
      );
      return {
        url,
        authorization,
        headers: {
          authorization: `DPoP ${authorization.accessToken}`,
          ...(proof ? { dpop: proof } : {}),
        },
      };
    });
  };
  const make = createCustomHttpClient(prepared, fetchImpl, prepare);
  if (target.httpAuthorization?._tag === "Dpop" && !options.createDpopProof) {
    const runtime = appAtomRegistry.get(connectionAtomRuntime);
    if (AsyncResult.isSuccess(runtime))
      return Effect.runPromise(Effect.provide(make, runtime.value));
  }
  return Effect.runPromise(make);
}

export async function buildWebCustomAuthHeaders(
  target: WebCustomApiTarget,
  method: string,
  url: string,
  options: BuildWebCustomAuthHeadersOptions = {},
): Promise<WebCustomAuthHeadersResult> {
  const base = new URL(target.httpBaseUrl ?? options.fallbackOrigin ?? readFallbackOrigin());
  const absolute = new URL(url, base);
  if (absolute.origin !== base.origin)
    throw new CustomHttpError({ message: "Unexpected custom API origin" });
  const prefix = base.pathname.replace(/\/$/u, "");
  const path = absolute.pathname.startsWith(prefix + "/api/custom/")
    ? absolute.pathname.slice(prefix.length)
    : absolute.pathname;
  const client = await webClient(target, options);
  const prepared = await client.prepareRequest(
    path + absolute.search,
    normalizeMethod(method),
    options.extraHeaders,
  );
  const authKind =
    target.httpAuthorization?._tag === "Dpop"
      ? "dpop"
      : target.httpAuthorization?._tag === "Bearer"
        ? "bearer"
        : prepared.credentials === "omit"
          ? "desktop-bearer"
          : "cookie";
  return {
    headers: headerRecord(prepared.headers, options.extraHeaders),
    credentials: prepared.credentials,
    authKind,
  };
}

export async function fetchWebCustomApi(
  path: string,
  options: FetchWebCustomApiOptions = {},
): Promise<Response> {
  const {
    method,
    body,
    headers,
    signal,
    environmentId,
    target: explicit,
    fetchImpl = globalThis.fetch,
    timeoutMs,
    throwOnHttpError,
    retryOnUnauthorized,
    fallbackOrigin,
    readPrimaryEnvId,
    readConnection,
    createDpopProof,
    refreshDpopTarget,
    nowMs,
    readDesktopBearerToken,
    hasDesktopBridge,
    ...init
  } = options;
  const target =
    explicit ?? resolveWebCustomApiTarget(environmentId, { readPrimaryEnvId, readConnection });
  const client = await webClient(
    target,
    {
      fallbackOrigin,
      createDpopProof,
      refreshDpopTarget,
      nowMs,
      readDesktopBearerToken,
      hasDesktopBridge,
      retryOnUnauthorized,
    },
    (url, request) =>
      fetchImpl(target.httpBaseUrl ? url : path, {
        ...init,
        ...request,
        headers: headerRecord(new Headers(request?.headers), headers),
      }),
  );
  return client.request(path, {
    method: normalizeMethod(method),
    returnErrorResponse: !throwOnHttpError,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(retryOnUnauthorized === undefined ? {} : { retryOnUnauthorized }),
    ...(headers ? { headers } : {}),
    ...(body == null ? {} : { body }),
    ...(signal ? { signal } : {}),
  });
}

export function __resetCustomHttpClientForTests(): void {
  // The connection runtime owns the signer and its key cache.
}
