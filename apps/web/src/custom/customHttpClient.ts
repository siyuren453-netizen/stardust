import type { AuthorizedRemoteHttpEnvironment } from "@t3tools/client-runtime/authorization";
import {
  type ConnectionAttemptError,
  DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS,
  type DirectDpopConnection,
  type PreparedConnection,
  type PreparedHttpAuthorization,
} from "@t3tools/client-runtime/connection";
import { DpopProof } from "@t3tools/client-runtime/relay";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import { layer as dpopLayer, loadOrCreateProofKey } from "../cloud/dpop";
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

// client-runtime does not export the service class directly; Effect services resolve by key.
class RemoteEnvironmentAuthorizationRef extends Context.Service<
  RemoteEnvironmentAuthorizationRef,
  {
    readonly authorizeDpopHttp: (input: {
      readonly expectedEnvironmentId: EnvironmentId;
      readonly rejectedAccessToken?: string;
    }) => Effect.Effect<AuthorizedRemoteHttpEnvironment, ConnectionAttemptError>;
    readonly authorizeDirectDpopHttp: (
      connection: DirectDpopConnection,
      rejectedAccessToken?: string,
    ) => Effect.Effect<
      Extract<PreparedHttpAuthorization, { readonly _tag: "Dpop" }>,
      ConnectionAttemptError
    >;
  }
  // @effect-diagnostics-next-line deterministicKeys:off
>()("@t3tools/client-runtime/authorization/service/RemoteEnvironmentAuthorization") {}

let cachedDpopKeyPromise: Promise<DpopProof.DpopProofKey | null> | null = null;

function readFallbackOrigin(): string {
  if (typeof window !== "undefined" && window.location?.href) {
    return window.location.href;
  }
  return "http://127.0.0.1";
}

function normalizeHeaders(input?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!input) return result;
  if (input instanceof Headers) {
    input.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }
  if (Array.isArray(input)) {
    for (const [key, value] of input) {
      result[key] = value;
    }
    return result;
  }
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

function deleteHeaderCaseInsensitive(headers: Record<string, string>, targetName: string): void {
  const lowered = targetName.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lowered) {
      delete headers[key];
    }
  }
}

function setHeaderCaseInsensitive(
  headers: Record<string, string>,
  name: string,
  value: string,
): void {
  deleteHeaderCaseInsensitive(headers, name);
  headers[name] = value;
}

function resolveAbsoluteUrl(url: string, fallbackOrigin: string): string {
  try {
    return new URL(url, fallbackOrigin).toString();
  } catch {
    return url;
  }
}

async function loadBrowserDpopKey(): Promise<DpopProof.DpopProofKey | null> {
  if (cachedDpopKeyPromise === null) {
    cachedDpopKeyPromise = Effect.runPromise(
      loadOrCreateProofKey().pipe(Effect.provide(dpopLayer)),
    ).catch(() => {
      cachedDpopKeyPromise = null;
      return null;
    });
  }
  return cachedDpopKeyPromise;
}

async function createBrowserDpopProof(input: DpopProofInput): Promise<string | null> {
  const key = await loadBrowserDpopKey();
  if (!key) return null;
  return Effect.runPromise(
    DpopProof.createProof({
      method: input.method,
      url: input.url,
      accessToken: input.accessToken,
      key,
    }).pipe(Effect.provide(dpopLayer)),
  ).catch(() => null);
}

async function refreshDpopTargetFromRuntime(
  target: WebCustomApiTarget,
  rejectedAccessToken?: string,
): Promise<WebCustomApiTarget | null> {
  if (typeof window === "undefined") {
    return null;
  }
  if (target.httpAuthorization?._tag !== "Dpop" || target.environmentId === null) {
    return null;
  }
  const currentAuth = target.httpAuthorization;
  try {
    const runtimeResult = appAtomRegistry.get(connectionAtomRuntime);
    if (!AsyncResult.isSuccess(runtimeResult)) {
      return null;
    }
    const remoteOption = await Effect.runPromise(
      Effect.serviceOption(RemoteEnvironmentAuthorizationRef).pipe(
        Effect.provide(runtimeResult.value),
      ),
    );
    if (Option.isNone(remoteOption)) {
      return null;
    }
    const remote = remoteOption.value;
    if (currentAuth.directConnection !== undefined) {
      const nextAuth = await Effect.runPromise(
        remote.authorizeDirectDpopHttp(currentAuth.directConnection, rejectedAccessToken),
      );
      return {
        ...target,
        httpAuthorization: nextAuth,
      };
    }
    const nextEnv = await Effect.runPromise(
      remote.authorizeDpopHttp({
        expectedEnvironmentId: target.environmentId,
        ...(rejectedAccessToken === undefined ? {} : { rejectedAccessToken }),
      }),
    );
    const nextBaseUrl =
      target.connection?.target._tag === "RelayConnectionTarget"
        ? nextEnv.httpBaseUrl
        : target.httpBaseUrl;
    return {
      ...target,
      httpBaseUrl: nextBaseUrl,
      httpAuthorization: nextEnv.httpAuthorization,
    };
  } catch {
    return null;
  }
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

export async function buildWebCustomAuthHeaders(
  target: WebCustomApiTarget,
  method: string,
  url: string,
  options?: BuildWebCustomAuthHeadersOptions,
): Promise<WebCustomAuthHeadersResult> {
  const headers = normalizeHeaders(options?.extraHeaders);
  const normalizedMethod = method.trim().toUpperCase() || "GET";
  const fallbackOrigin = options?.fallbackOrigin ?? readFallbackOrigin();

  if (target.httpAuthorization?._tag === "Bearer") {
    deleteHeaderCaseInsensitive(headers, "DPoP");
    setHeaderCaseInsensitive(headers, "Authorization", `Bearer ${target.httpAuthorization.token}`);
    return { headers, credentials: "omit", authKind: "bearer" };
  }

  if (target.httpAuthorization?._tag === "Dpop") {
    const accessToken = target.httpAuthorization.accessToken;
    const absoluteUrl = resolveAbsoluteUrl(url, fallbackOrigin);
    const createProof = options?.createDpopProof ?? createBrowserDpopProof;
    const proof = await createProof({
      method: normalizedMethod,
      url: absoluteUrl,
      accessToken,
    }).catch(() => null);
    setHeaderCaseInsensitive(headers, "Authorization", `DPoP ${accessToken}`);
    if (proof) {
      setHeaderCaseInsensitive(headers, "DPoP", proof);
    } else {
      deleteHeaderCaseInsensitive(headers, "DPoP");
    }
    return { headers, credentials: "omit", authKind: "dpop" };
  }

  const hasDesktopBridge =
    options?.hasDesktopBridge ??
    (typeof window !== "undefined" && window.desktopBridge !== undefined);
  if (hasDesktopBridge && target.isPrimaryTarget) {
    const readDesktopToken = options?.readDesktopBearerToken ?? readDesktopPrimaryBearerToken;
    const token = await readDesktopToken().catch(() => null);
    if (token) {
      deleteHeaderCaseInsensitive(headers, "DPoP");
      setHeaderCaseInsensitive(headers, "Authorization", `Bearer ${token}`);
      return { headers, credentials: "omit", authKind: "desktop-bearer" };
    }
  }

  return { headers, credentials: "include", authKind: "cookie" };
}

function isBodyReplayable(body: BodyInit | null | undefined): boolean {
  if (body === null || body === undefined) return true;
  return typeof ReadableStream === "undefined" || !(body instanceof ReadableStream);
}

function didDpopTargetChange(previous: WebCustomApiTarget, next: WebCustomApiTarget): boolean {
  if (next.httpBaseUrl !== previous.httpBaseUrl) return true;
  if (next.httpAuthorization?._tag !== previous.httpAuthorization?._tag) return true;
  if (previous.httpAuthorization?._tag === "Dpop" && next.httpAuthorization?._tag === "Dpop") {
    return next.httpAuthorization.accessToken !== previous.httpAuthorization.accessToken;
  }
  return false;
}

export async function fetchWebCustomApi(
  path: string,
  options?: FetchWebCustomApiOptions,
): Promise<Response> {
  const {
    method: rawMethod,
    environmentId,
    target: explicitTarget,
    headers: extraHeaders,
    fallbackOrigin,
    fetchImpl = globalThis.fetch,
    retryOnUnauthorized = true,
    nowMs = Date.now,
    createDpopProof,
    readDesktopBearerToken,
    hasDesktopBridge,
    readPrimaryEnvId,
    readConnection,
    refreshDpopTarget = refreshDpopTargetFromRuntime,
    ...requestInit
  } = options ?? {};

  const method = (rawMethod ?? "GET").trim().toUpperCase() || "GET";
  let target =
    explicitTarget ??
    resolveWebCustomApiTarget(environmentId, {
      readPrimaryEnvId,
      readConnection,
    });

  if (
    retryOnUnauthorized &&
    !requestInit.signal?.aborted &&
    target.httpAuthorization?._tag === "Dpop" &&
    target.httpAuthorization.expiresAtEpochMs <= nowMs() + DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS
  ) {
    const refreshed = await refreshDpopTarget(target).catch(() => null);
    if (refreshed !== null) {
      target = refreshed;
    }
  }

  const sendAttempt = async (attemptTarget: WebCustomApiTarget): Promise<Response> => {
    const url = buildWebCustomApiUrl(path, attemptTarget.httpBaseUrl, fallbackOrigin);
    const auth = await buildWebCustomAuthHeaders(attemptTarget, method, url, {
      extraHeaders,
      fallbackOrigin,
      createDpopProof,
      readDesktopBearerToken,
      hasDesktopBridge,
    });
    return fetchImpl(url, {
      ...requestInit,
      method,
      headers: auth.headers,
      credentials: auth.credentials,
    });
  };

  const response = await sendAttempt(target);

  if (
    response.status === 401 &&
    retryOnUnauthorized &&
    !requestInit.signal?.aborted &&
    isBodyReplayable(requestInit.body) &&
    target.httpAuthorization?._tag === "Dpop"
  ) {
    const refreshed = await refreshDpopTarget(target, target.httpAuthorization.accessToken).catch(
      () => null,
    );
    if (refreshed !== null && didDpopTargetChange(target, refreshed)) {
      void response.body?.cancel().catch(() => undefined);
      return sendAttempt(refreshed);
    }
  }

  return response;
}

export function __resetCustomHttpClientForTests(): void {
  cachedDpopKeyPromise = null;
}
