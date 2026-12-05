import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import type { HttpMethod } from "effect/http";
import type { CustomEventTopic } from "@t3tools/shared/custom/custom-streams";
import { RemoteEnvironmentAuthorization } from "./authorization/service.ts";
import type { PreparedConnection } from "./connection/model.ts";
import { ManagedRelayDpopSigner } from "./relay/managedRelay.ts";
import {
  prepareEnvironmentHttpRequest,
  type EnvironmentHttpAuthHeaders,
} from "./state/environmentHttpAuth.ts";

type Target = Pick<
  PreparedConnection,
  "environmentId" | "httpBaseUrl" | "httpAuthorization" | "target"
>;
export interface CustomHttpOptions {
  readonly method?: HttpMethod.HttpMethod;
  readonly body?: BodyInit;
  readonly headers?: HeadersInit;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly parseJson?: boolean;
  readonly retryOnUnauthorized?: boolean;
  readonly returnErrorResponse?: boolean;
}

const defaultFalse = Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false)));
export class CustomHttpError extends Schema.TaggedError<CustomHttpError>()("CustomHttpError", {
  message: Schema.String,
  status: Schema.optionalKey(Schema.Number),
  traceId: Schema.optionalKey(Schema.String),
  dpopFailureReason: Schema.optionalKey(Schema.String),
  code: Schema.optionalKey(Schema.String),
  aborted: defaultFalse,
  timedOut: defaultFalse,
  cause: Schema.optionalKey(Schema.Unknown),
}) {}

const isCustomHttpError = Schema.is(CustomHttpError);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function responseError(response: Response): Promise<CustomHttpError> {
  const body: unknown = await response.json().catch(() => null);
  const root = isRecord(body) ? body : {};
  const error = isRecord(root.error) ? root.error : {};
  const field = (key: string) => {
    const value = root[key] ?? error[key];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  const traceId =
    response.headers.get("x-t3-trace-id") || response.headers.get("x-trace-id") || field("traceId");
  const code = field("code") ?? field("errorCode");
  const reason = response.headers.get("x-dpop-failure-reason") || field("dpopFailureReason");
  return new CustomHttpError({
    message: field("message") ?? field("error") ?? `HTTP ${response.status}`,
    status: response.status,
    ...(traceId ? { traceId } : {}),
    ...(code ? { code } : {}),
    ...(reason ? { dpopFailureReason: reason } : {}),
  });
}

function abortError(timedOut: boolean) {
  return new CustomHttpError({
    message: timedOut ? "Request timed out" : "Request cancelled",
    aborted: true,
    timedOut,
  });
}

export interface CustomEventRequest {
  readonly url: string;
  readonly headers: Headers;
  readonly credentials: RequestCredentials;
}

function customUrl(baseUrl: string, pathname: string) {
  const base = new URL(baseUrl);
  if (!pathname.startsWith("/api/custom/") || !["http:", "https:"].includes(base.protocol)) {
    throw new CustomHttpError({ message: "Invalid custom API address" });
  }
  const url = new URL(base.pathname.replace(/\/$/u, "") + pathname, base.origin);
  if (
    url.origin !== base.origin ||
    !url.pathname.startsWith(base.pathname.replace(/\/$/u, "") + "/api/custom/")
  ) {
    throw new CustomHttpError({ message: "Invalid custom API path" });
  }
  return url.href;
}

function eventsPath(topics: readonly CustomEventTopic[]) {
  const list = [...new Set(topics)].join(",");
  return list ? "/api/custom/events?topics=" + encodeURIComponent(list) : "/api/custom/events";
}

type CustomHttpRequestPreparer = (
  input: Parameters<typeof prepareEnvironmentHttpRequest>[0],
) => Effect.Effect<
  {
    readonly url: string;
    readonly headers: EnvironmentHttpAuthHeaders | Readonly<Record<string, string | undefined>>;
    readonly authorization: PreparedConnection["httpAuthorization"];
  },
  Effect.Error<ReturnType<typeof prepareEnvironmentHttpRequest>>
>;

export const createCustomHttpClient = Effect.fn("customHttp.createClient")(function* (
  prepared: Target,
  fetchImpl: typeof fetch = globalThis.fetch,
  prepareRequestImpl: CustomHttpRequestPreparer = prepareEnvironmentHttpRequest,
) {
  const signer = yield* Effect.serviceOption(ManagedRelayDpopSigner);
  const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);

  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());

  async function withCancellation<T>(
    options: Pick<CustomHttpOptions, "signal" | "timeoutMs">,
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const external = options.signal;
    if (external?.aborted) throw abortError(false);
    const timeoutMs = options.timeoutMs ?? 15_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0)
      throw new CustomHttpError({ message: "Invalid timeout" });
    const operation = Effect.tryPromise({
      try: (signal) =>
        run(
          external
            ? timeoutMs === 0
              ? external
              : typeof AbortSignal.any === "function"
                ? AbortSignal.any([external, signal])
                : signal
            : signal,
        ),
      catch: (cause) =>
        isCustomHttpError(cause)
          ? cause
          : new CustomHttpError({
              message: cause instanceof Error ? cause.message : "Request failed",
              cause,
            }),
    });
    const bounded =
      timeoutMs === 0
        ? operation
        : operation.pipe(
            Effect.timeoutOrElse({
              duration: timeoutMs,
              orElse: () => Effect.fail(abortError(true)),
            }),
          );
    try {
      return await runPromise(bounded, external ? { signal: external } : {});
    } catch (cause) {
      if (external?.aborted) throw abortError(false);
      throw cause;
    }
  }

  async function prepare(
    path: string,
    method: HttpMethod.HttpMethod,
    extra: HeadersInit | undefined,
    signal: AbortSignal,
    rejectedAccessToken?: string,
  ) {
    const target = await runPromise(
      prepareRequestImpl({
        prepared,
        signer,
        remoteAuthorization,
        method,
        rejectedAccessToken,
        url: (base) => customUrl(base, path),
      }),
      { signal },
    );
    if (signal.aborted) throw abortError(false);
    const headers = new Headers(extra);
    headers.delete("authorization");
    headers.delete("dpop");
    for (const [key, value] of Object.entries(target.headers)) {
      if (value !== undefined) headers.set(key, value);
    }
    const credentials: RequestCredentials = target.authorization === null ? "include" : "omit";
    const request = { url: target.url, headers, credentials };
    const token =
      target.authorization?._tag === "Dpop" ? target.authorization.accessToken : undefined;
    return { request, token };
  }

  function request(
    path: string,
    options?: CustomHttpOptions & { parseJson?: false },
  ): Promise<Response>;
  function request(path: string, options: CustomHttpOptions): Promise<unknown>;
  function request(path: string, options: CustomHttpOptions = {}): Promise<unknown> {
    return withCancellation(options, async (signal) => {
      const method = options.method ?? "GET";
      let rejected: string | undefined;
      let firstFailure: CustomHttpError | undefined;
      let firstResponse: Response | undefined;
      for (;;) {
        let attempt: Awaited<ReturnType<typeof prepare>>;
        try {
          attempt = await prepare(path, method, options.headers, signal, rejected);
        } catch (cause: unknown) {
          if (!signal.aborted && options.returnErrorResponse && firstResponse) {
            return firstResponse;
          }
          throw firstFailure ?? cause;
        }
        if (signal.aborted) throw abortError(false);
        const response = await fetchImpl(attempt.request.url, {
          method,
          headers: attempt.request.headers,
          credentials: attempt.request.credentials,
          signal,
          redirect: "error",
          ...(options.body === undefined ? {} : { body: options.body }),
        });
        if (response.ok) {
          if (!options.parseJson) return response;
          try {
            return (await response.json()) as unknown;
          } catch (cause) {
            const traceId =
              response.headers.get("x-t3-trace-id") || response.headers.get("x-trace-id");
            throw new CustomHttpError({
              message: "Invalid JSON response",
              status: response.status,
              cause,
              ...(traceId ? { traceId } : {}),
            });
          }
        }
        const canRetryUnauthorized =
          options.retryOnUnauthorized !== false &&
          response.status === 401 &&
          Boolean(attempt.token) &&
          rejected === undefined &&
          !(typeof ReadableStream !== "undefined" && options.body instanceof ReadableStream);
        if (!canRetryUnauthorized) {
          if (options.returnErrorResponse) return response;
          throw await responseError(response);
        }
        if (options.returnErrorResponse) {
          firstResponse = response;
        } else {
          firstFailure = await responseError(response);
        }
        rejected = attempt.token;
      }
    });
  }

  const prepareRequest = (
    path: string,
    method: HttpMethod.HttpMethod = "GET",
    headers?: HeadersInit,
    signal?: AbortSignal,
  ) =>
    withCancellation(
      signal ? { signal } : {},
      async (active) => (await prepare(path, method, headers, active)).request,
    );

  const prepareEvents = (topics: readonly CustomEventTopic[], signal?: AbortSignal) =>
    prepareRequest(eventsPath(topics), "GET", { Accept: "text/event-stream" }, signal);

  // Native EventSource and browser fetch expose different stream readers. The adapter owns one connection until EOF.
  async function runEventStream(
    topics: readonly CustomEventTopic[],
    signal: AbortSignal,
    connect: (
      request: CustomEventRequest,
      signal: AbortSignal,
      onMessage: () => void,
    ) => Promise<void>,
  ) {
    let delay = 1_500;
    let rejected: string | undefined;
    while (!signal.aborted) {
      let token: string | undefined;
      try {
        await withCancellation({ signal, timeoutMs: 0 }, async (active) => {
          const attempt = await prepare(
            eventsPath(topics),
            "GET",
            { Accept: "text/event-stream" },
            active,
            rejected,
          );
          token = attempt.token;
          await connect(attempt.request, active, () => {
            delay = 1_500;
            rejected = undefined;
          });
        });
      } catch (cause) {
        if (signal.aborted) return;
        if (isCustomHttpError(cause) && cause.status === 401 && token && rejected === undefined) {
          rejected = token;
          continue;
        }
        if (
          isCustomHttpError(cause) &&
          cause.status !== undefined &&
          cause.status >= 400 &&
          cause.status < 500 &&
          ![401, 408, 429].includes(cause.status)
        )
          throw cause;
      }
      rejected = undefined;
      if (signal.aborted) return;
      await runPromise(Effect.sleep(delay), { signal }).catch((cause: unknown) => {
        if (!signal.aborted) throw cause;
      });
      delay = Math.min(delay * 2, 30_000);
    }
  }

  return { request, prepareRequest, prepareEvents, runEventStream };
});
