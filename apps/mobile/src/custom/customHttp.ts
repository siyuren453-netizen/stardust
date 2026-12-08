import { prepareEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { createCustomHttpClient, CustomHttpError } from "@t3tools/client-runtime/custom-http";
import {
  DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
  type DirectDpopConnection,
  type PreparedConnection,
  type PreparedHttpAuthorization,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId, PHONE_LOCAL_HTTP_ORIGIN } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export type CustomHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export const MOBILE_DPOP_PROACTIVE_REFRESH_SKEW_MS = DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS;
export const DEFAULT_CUSTOM_API_TIMEOUT_MS = 15_000;

const MAX_SUPERSEDED_DPOP_TOKENS = 16;

export interface CustomDpopAuthorizationContext {
  readonly accessToken: string;
  readonly expiresAtEpochMs?: number | undefined;
  readonly environmentId?: EnvironmentId | undefined;
  readonly directConnection?: DirectDpopConnection | undefined;
  readonly targetTag?: PreparedConnection["target"]["_tag"] | undefined;
}

export interface CustomDpopRefreshResult {
  readonly accessToken: string;
  readonly expiresAtEpochMs?: number | undefined;
  readonly httpBaseUrl?: string | undefined;
  readonly refreshToken?: string | undefined;
}

export type CustomDpopRefreshReason = "proactive" | "unauthorized";

export type CustomDpopProofGenerator = (input: {
  readonly method: CustomHttpMethod;
  readonly url: string;
  readonly accessToken: string;
}) => Promise<string>;

export type CustomDpopTokenRefresher = (input: {
  readonly dpop: CustomDpopAuthorizationContext;
  readonly rejectedAccessToken: string;
  readonly reason?: CustomDpopRefreshReason | undefined;
  readonly signal?: AbortSignal | undefined;
}) => Promise<CustomDpopRefreshResult | null>;

export type DefaultMobileDpopTokenRefresher = (input: {
  readonly dpop: CustomDpopAuthorizationContext;
  readonly rejectedAccessToken: string;
  readonly fallbackHttpBaseUrl: string;
  readonly reason?: CustomDpopRefreshReason | undefined;
  readonly signal?: AbortSignal | undefined;
}) => Promise<CustomDpopRefreshResult | null>;

export interface CustomServerConnection {
  readonly httpBaseUrl: string;
  readonly bearerToken?: string | null | undefined;
  readonly authorizationHeader?: string | null | undefined;
  readonly dpopProofHeader?: string | null | undefined;
  readonly dpop?: CustomDpopAuthorizationContext | undefined;
  readonly createDpopProof?: CustomDpopProofGenerator | undefined;
  readonly refreshDpopToken?: CustomDpopTokenRefresher | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

export interface ResolvedCustomDpopRequestTarget {
  readonly httpBaseUrl: string;
  readonly accessToken: string | null;
  readonly expiresAtEpochMs?: number | undefined;
  readonly refreshed: boolean;
}

interface CachedDpopCredential {
  readonly accessToken: string;
  readonly expiresAtEpochMs?: number | undefined;
  readonly httpBaseUrl?: string | undefined;
  readonly sourceHttpBaseUrls: ReadonlySet<string>;
  readonly refreshToken?: string | undefined;
  readonly supersededTokens: ReadonlySet<string>;
}

interface InFlightDpopRefresh {
  readonly promise: Promise<CustomDpopRefreshResult | null>;
}

let defaultDpopTokenRefresherOverride: DefaultMobileDpopTokenRefresher | null = null;
const dpopCredentialCache = new Map<string, CachedDpopCredential>();
const inFlightDpopRefreshes = new Map<string, InFlightDpopRefresh>();

export function __resetCustomHttpAuthCacheForTests(): void {
  dpopCredentialCache.clear();
  inFlightDpopRefreshes.clear();
}

export function __setDefaultDpopTokenRefresherForTests(
  refresher: DefaultMobileDpopTokenRefresher | null,
): void {
  defaultDpopTokenRefresherOverride = refresher;
  dpopCredentialCache.clear();
  inFlightDpopRefreshes.clear();
}

function normalizeNonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeHttpBaseUrlForCompare(value: string | null | undefined): string | null {
  const cleaned = normalizeNonEmpty(value);
  return cleaned !== null ? cleaned.replace(/\/+$/u, "") : null;
}

function resolveCachedHttpBaseUrlForConnection(
  connectionHttpBaseUrl: string,
  cached: Pick<CachedDpopCredential, "httpBaseUrl" | "sourceHttpBaseUrls"> | null | undefined,
): string {
  const cachedBaseUrl = normalizeNonEmpty(cached?.httpBaseUrl);
  if (cachedBaseUrl === null) {
    return connectionHttpBaseUrl;
  }
  const normalizedConnection = normalizeHttpBaseUrlForCompare(connectionHttpBaseUrl);
  const normalizedCached = normalizeHttpBaseUrlForCompare(cachedBaseUrl);
  if (normalizedConnection === null || normalizedConnection === normalizedCached) {
    return cachedBaseUrl;
  }
  // Only honor a cached URL rotation for callers still holding the stale origin that triggered it;
  // when the connection manager switches routes (e.g. Tailscale HTTPS -> LAN), always keep the new route.
  if (cached?.sourceHttpBaseUrls.has(normalizedConnection)) {
    return cachedBaseUrl;
  }
  return connectionHttpBaseUrl;
}

function normalizeFiniteEpochMs(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function resolveDpopConnectionCacheKey(
  connection: Pick<CustomServerConnection, "httpBaseUrl" | "dpop">,
): string | null {
  const dpop = connection.dpop;
  if (!dpop) return null;
  const directConnectionId = normalizeNonEmpty(dpop.directConnection?.connectionId);
  if (directConnectionId !== null) {
    return `direct:${directConnectionId}`;
  }
  if (dpop.environmentId !== undefined) {
    return `env:${String(dpop.environmentId)}`;
  }
  const normalizedBaseUrl = normalizeNonEmpty(connection.httpBaseUrl);
  return normalizedBaseUrl !== null ? `url:${normalizedBaseUrl}` : null;
}

function isExpiringWithinSkew(
  expiresAtEpochMs: number | undefined,
  nowEpochMs: number,
  skewMs: number = MOBILE_DPOP_PROACTIVE_REFRESH_SKEW_MS,
): boolean {
  const normalized = normalizeFiniteEpochMs(expiresAtEpochMs);
  if (normalized === undefined) return false;
  return normalized <= nowEpochMs + skewMs;
}

function readCachedCredentialForConnection(
  connection: Pick<CustomServerConnection, "httpBaseUrl" | "dpop">,
): CachedDpopCredential | null {
  const dpop = connection.dpop;
  const cacheKey = resolveDpopConnectionCacheKey(connection);
  if (!dpop || cacheKey === null) return null;

  const cached = dpopCredentialCache.get(cacheKey);
  if (!cached) return null;

  const initialToken = normalizeNonEmpty(dpop.accessToken);
  if (initialToken === null) return null;

  const initialExpires = normalizeFiniteEpochMs(dpop.expiresAtEpochMs);
  const cachedExpires = normalizeFiniteEpochMs(cached.expiresAtEpochMs);

  if (cached.accessToken === initialToken) {
    return cached;
  }
  if (cached.supersededTokens.has(initialToken)) {
    return cached;
  }
  if (
    initialExpires !== undefined &&
    cachedExpires !== undefined &&
    cachedExpires > initialExpires
  ) {
    return cached;
  }
  return null;
}

function recordRefreshedCredentialInCache(input: {
  readonly cacheKey: string;
  readonly initialAccessToken: string;
  readonly rejectedAccessToken: string;
  readonly sourceHttpBaseUrl?: string | undefined;
  readonly result: CustomDpopRefreshResult;
}): CustomDpopRefreshResult | null {
  const nextAccessToken = normalizeNonEmpty(input.result.accessToken);
  if (nextAccessToken === null) return null;

  const nextHttpBaseUrl = normalizeNonEmpty(input.result.httpBaseUrl) ?? undefined;
  const nextExpiresAtEpochMs = normalizeFiniteEpochMs(input.result.expiresAtEpochMs);
  const nextRefreshToken = normalizeNonEmpty(input.result.refreshToken) ?? undefined;

  const previous = dpopCredentialCache.get(input.cacheKey);
  const supersededList: string[] = [];
  const pushSuperseded = (token: string | null | undefined) => {
    const cleaned = normalizeNonEmpty(token);
    if (cleaned === null || cleaned === nextAccessToken || supersededList.includes(cleaned)) {
      return;
    }
    supersededList.push(cleaned);
  };

  if (previous) {
    for (const token of previous.supersededTokens) {
      pushSuperseded(token);
    }
    pushSuperseded(previous.accessToken);
  }
  pushSuperseded(input.initialAccessToken);
  pushSuperseded(input.rejectedAccessToken);

  const boundedSuperseded = new Set(supersededList.slice(-MAX_SUPERSEDED_DPOP_TOKENS));
  const resolvedHttpBaseUrl = nextHttpBaseUrl ?? previous?.httpBaseUrl;
  const resolvedRefreshToken = nextRefreshToken ?? previous?.refreshToken;
  const normalizedPreviousBase = normalizeHttpBaseUrlForCompare(previous?.httpBaseUrl);
  const normalizedNextBase = normalizeHttpBaseUrlForCompare(resolvedHttpBaseUrl);
  const normalizedSourceBase = normalizeHttpBaseUrlForCompare(input.sourceHttpBaseUrl);
  const nextSourceHttpBaseUrls = new Set<string>();
  if (
    previous &&
    (normalizedNextBase === null ||
      normalizedPreviousBase === null ||
      normalizedNextBase === normalizedPreviousBase)
  ) {
    for (const origin of previous.sourceHttpBaseUrls) {
      nextSourceHttpBaseUrls.add(origin);
    }
  }
  if (normalizedSourceBase !== null) {
    nextSourceHttpBaseUrls.add(normalizedSourceBase);
  }

  dpopCredentialCache.set(input.cacheKey, {
    accessToken: nextAccessToken,
    ...(nextExpiresAtEpochMs !== undefined ? { expiresAtEpochMs: nextExpiresAtEpochMs } : {}),
    ...(resolvedHttpBaseUrl !== undefined ? { httpBaseUrl: resolvedHttpBaseUrl } : {}),
    sourceHttpBaseUrls: nextSourceHttpBaseUrls,
    ...(resolvedRefreshToken !== undefined ? { refreshToken: resolvedRefreshToken } : {}),
    supersededTokens: boundedSuperseded,
  });

  return {
    accessToken: nextAccessToken,
    ...(nextExpiresAtEpochMs !== undefined ? { expiresAtEpochMs: nextExpiresAtEpochMs } : {}),
    ...(resolvedHttpBaseUrl !== undefined ? { httpBaseUrl: resolvedHttpBaseUrl } : {}),
    ...(resolvedRefreshToken !== undefined ? { refreshToken: resolvedRefreshToken } : {}),
  };
}

function invalidateCachedAccessToken(cacheKey: string, rejectedAccessToken: string): void {
  const existing = dpopCredentialCache.get(cacheKey);
  if (!existing) return;
  if (existing.accessToken === rejectedAccessToken) {
    dpopCredentialCache.delete(cacheKey);
  }
}

async function withConnectionContext<A, E>(effect: Effect.Effect<A, E>) {
  const [{ connectionAtomRuntime }, { appAtomRegistry }, { AsyncResult }] = await Promise.all([
    import("../connection/runtime"),
    import("../state/atom-registry"),
    import("effect/reactivity"),
  ]);
  const runtime = appAtomRegistry.get(connectionAtomRuntime);
  if (!AsyncResult.isSuccess(runtime)) {
    throw new CustomHttpError({ message: "Environment unavailable" });
  }
  return Effect.runPromise(effect.pipe(Effect.provide(runtime.value)));
}

function toHttpTarget(connection: CustomServerConnection) {
  const { dpop, httpBaseUrl } = connection;
  const environmentId = dpop?.environmentId ?? EnvironmentId.make(httpBaseUrl);
  const target =
    dpop?.targetTag === "RelayConnectionTarget"
      ? new RelayConnectionTarget({ environmentId, label: "" })
      : new PrimaryConnectionTarget({
          environmentId,
          label: "",
          httpBaseUrl,
          wsBaseUrl: httpBaseUrl,
        });
  const bearer =
    /^Bearer\s+(.+)$/iu.exec(connection.authorizationHeader?.trim() ?? "")?.[1] ??
    connection.bearerToken?.trim();
  const httpAuthorization: PreparedHttpAuthorization | null = dpop
    ? {
        _tag: "Dpop",
        accessToken: dpop.accessToken,
        expiresAtEpochMs: dpop.expiresAtEpochMs ?? Number.MAX_SAFE_INTEGER,
        ...(dpop.directConnection ? { directConnection: dpop.directConnection } : {}),
      }
    : bearer
      ? { _tag: "Bearer", token: bearer }
      : null;
  return { environmentId, httpBaseUrl, target, httpAuthorization };
}

async function refreshMobileRuntimeDpopToken(
  input: Parameters<DefaultMobileDpopTokenRefresher>[0],
): Promise<CustomDpopRefreshResult | null> {
  const target = toHttpTarget({ httpBaseUrl: input.fallbackHttpBaseUrl, dpop: input.dpop });
  let renewed: CustomDpopRefreshResult | null = null;
  const client = await withConnectionContext(
    createCustomHttpClient(target, undefined, (request) =>
      prepareEnvironmentHttpRequest({
        ...request,
        rejectedAccessToken: input.reason === "proactive" ? undefined : input.rejectedAccessToken,
      }).pipe(
        Effect.tap((prepared) =>
          Effect.sync(() => {
            if (prepared.authorization?._tag === "Dpop") {
              renewed = {
                accessToken: prepared.authorization.accessToken,
                expiresAtEpochMs: prepared.authorization.expiresAtEpochMs,
                httpBaseUrl: prepared.httpBaseUrl,
              };
            }
          }),
        ),
      ),
    ),
  );
  await client.prepareEvents([], input.signal);
  return renewed;
}

export function createDefaultMobileDpopRefresher(
  fallbackHttpBaseUrl: string,
): CustomDpopTokenRefresher {
  const refresh: CustomDpopTokenRefresher = (refreshInput) => {
    const refresher = defaultDpopTokenRefresherOverride ?? refreshMobileRuntimeDpopToken;
    return refresher({
      ...refreshInput,
      fallbackHttpBaseUrl,
    });
  };
  defaultRefresherFunctions.add(refresh);
  return refresh;
}

export function attachCustomDpopRefresher(
  connection: CustomServerConnection | null,
): CustomServerConnection | null {
  if (!connection) return null;
  if (!connection.dpop || connection.refreshDpopToken) {
    return connection;
  }
  const next: CustomServerConnection = { ...connection };
  Object.defineProperty(next, "refreshDpopToken", {
    value: createDefaultMobileDpopRefresher(connection.httpBaseUrl),
    enumerable: false,
    configurable: true,
    writable: false,
  });
  return next;
}

export function resolveCustomServerConnectionFromPrepared(
  prepared:
    | (Pick<PreparedConnection, "httpBaseUrl" | "httpAuthorization"> &
        Partial<Pick<PreparedConnection, "environmentId" | "target">>)
    | null
    | undefined,
): CustomServerConnection | null {
  if (!prepared || !prepared.httpBaseUrl || prepared.httpBaseUrl.trim().length === 0) {
    return null;
  }
  const auth = prepared.httpAuthorization;
  if (auth?._tag === "Bearer") {
    return {
      httpBaseUrl: prepared.httpBaseUrl,
      bearerToken: auth.token,
    };
  }
  if (auth?._tag === "Dpop") {
    const dpop: CustomDpopAuthorizationContext = {
      accessToken: auth.accessToken,
      ...(prepared.environmentId !== undefined ? { environmentId: prepared.environmentId } : {}),
      ...(auth.directConnection !== undefined ? { directConnection: auth.directConnection } : {}),
      ...(prepared.target !== undefined ? { targetTag: prepared.target._tag } : {}),
    };
    const expiresAtEpochMs = normalizeFiniteEpochMs(auth.expiresAtEpochMs);
    if (expiresAtEpochMs !== undefined) {
      // Keep expiresAtEpochMs non-enumerable on prepared connections so structural equality tests stay stable.
      Object.defineProperty(dpop, "expiresAtEpochMs", {
        value: expiresAtEpochMs,
        enumerable: false,
        configurable: true,
        writable: false,
      });
    }
    const connection: CustomServerConnection = {
      httpBaseUrl: prepared.httpBaseUrl,
      authorizationHeader: `DPoP ${auth.accessToken}`,
      dpop,
    };
    // Keep refreshDpopToken non-enumerable so structural equality assertions stay stable while
    // every resolved DPoP connection automatically gets default 401 and proactive refresh support.
    Object.defineProperty(connection, "refreshDpopToken", {
      value: createDefaultMobileDpopRefresher(prepared.httpBaseUrl),
      enumerable: false,
      configurable: true,
      writable: false,
    });
    return connection;
  }
  return {
    httpBaseUrl: prepared.httpBaseUrl,
  };
}

function racePromiseWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T | null> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve, reject) => {
    const onAbort = () => {
      resolve(null);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(signal.aborted ? null : value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) {
          resolve(null);
          return;
        }
        reject(error);
      },
    );
  });
}

export async function refreshCustomDpopConnection(
  connection: CustomServerConnection,
  input?: {
    readonly rejectedAccessToken?: string | undefined;
    readonly reason?: CustomDpopRefreshReason | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly nowMs?: (() => number) | undefined;
  },
): Promise<CustomDpopRefreshResult | null> {
  if (input?.signal?.aborted) return null;
  const dpop = connection.dpop;
  if (!dpop) return null;

  const initialAccessToken = normalizeNonEmpty(dpop.accessToken);
  if (initialAccessToken === null) return null;

  const reason: CustomDpopRefreshReason = input?.reason ?? "unauthorized";
  const nowEpochMs = (input?.nowMs ?? Date.now)();
  const cacheKey = resolveDpopConnectionCacheKey(connection);
  const currentCached = cacheKey !== null ? readCachedCredentialForConnection(connection) : null;
  const rejectedAccessToken =
    normalizeNonEmpty(input?.rejectedAccessToken) ??
    currentCached?.accessToken ??
    initialAccessToken;

  if (cacheKey !== null) {
    if (
      currentCached !== null &&
      currentCached.accessToken !== rejectedAccessToken &&
      !isExpiringWithinSkew(currentCached.expiresAtEpochMs, nowEpochMs)
    ) {
      const resolvedCachedBaseUrl = resolveCachedHttpBaseUrlForConnection(
        connection.httpBaseUrl,
        currentCached,
      );
      return {
        accessToken: currentCached.accessToken,
        ...(currentCached.expiresAtEpochMs !== undefined
          ? { expiresAtEpochMs: currentCached.expiresAtEpochMs }
          : {}),
        ...(resolvedCachedBaseUrl.trim().length > 0 ? { httpBaseUrl: resolvedCachedBaseUrl } : {}),
        ...(currentCached.refreshToken !== undefined
          ? { refreshToken: currentCached.refreshToken }
          : {}),
      };
    }

    if (reason === "unauthorized") {
      invalidateCachedAccessToken(cacheKey, rejectedAccessToken);
    }

    const existingInFlight = inFlightDpopRefreshes.get(cacheKey);
    if (existingInFlight !== undefined) {
      const shared = await racePromiseWithAbort(existingInFlight.promise, input?.signal);
      if (input?.signal?.aborted) return null;
      if (shared !== null && shared.accessToken !== rejectedAccessToken) {
        return shared;
      }
      if (reason === "proactive") {
        return shared;
      }
    }
  }

  if (input?.signal?.aborted) return null;

  const refreshDpopToken =
    connection.refreshDpopToken ?? createDefaultMobileDpopRefresher(connection.httpBaseUrl);

  const runPromise: Promise<CustomDpopRefreshResult | null> = (async () => {
    try {
      const renewed = await refreshDpopToken({
        dpop,
        rejectedAccessToken,
        reason,
        ...(input?.signal !== undefined ? { signal: input.signal } : {}),
      });
      if (!renewed) return null;
      const cleanedToken = normalizeNonEmpty(renewed.accessToken);
      if (cleanedToken === null) return null;

      if (cacheKey !== null) {
        return recordRefreshedCredentialInCache({
          cacheKey,
          initialAccessToken,
          rejectedAccessToken,
          sourceHttpBaseUrl: connection.httpBaseUrl,
          result: renewed,
        });
      }

      const cleanedBaseUrl = normalizeNonEmpty(renewed.httpBaseUrl) ?? undefined;
      const expiresAtEpochMs = normalizeFiniteEpochMs(renewed.expiresAtEpochMs);
      const refreshToken = normalizeNonEmpty(renewed.refreshToken) ?? undefined;
      return {
        accessToken: cleanedToken,
        ...(expiresAtEpochMs !== undefined ? { expiresAtEpochMs } : {}),
        ...(cleanedBaseUrl !== undefined ? { httpBaseUrl: cleanedBaseUrl } : {}),
        ...(refreshToken !== undefined ? { refreshToken } : {}),
      };
    } catch {
      return null;
    }
  })();

  if (cacheKey !== null) {
    const entry: InFlightDpopRefresh = { promise: runPromise };
    inFlightDpopRefreshes.set(cacheKey, entry);
    void runPromise.finally(() => {
      if (inFlightDpopRefreshes.get(cacheKey) === entry) {
        inFlightDpopRefreshes.delete(cacheKey);
      }
    });
  }

  return racePromiseWithAbort(runPromise, input?.signal);
}

export async function resolveCustomDpopRequestTarget(
  connection: CustomServerConnection,
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly nowMs?: (() => number) | undefined;
  },
): Promise<ResolvedCustomDpopRequestTarget> {
  const dpop = connection.dpop;
  if (!dpop) {
    return {
      httpBaseUrl: connection.httpBaseUrl,
      accessToken: null,
      refreshed: false,
    };
  }

  const nowFn = options?.nowMs ?? Date.now;
  const nowEpochMs = nowFn();
  const cached = readCachedCredentialForConnection(connection);
  const activeAccessToken = cached?.accessToken ?? normalizeNonEmpty(dpop.accessToken);
  const activeExpiresAtEpochMs =
    cached !== null ? cached.expiresAtEpochMs : normalizeFiniteEpochMs(dpop.expiresAtEpochMs);
  const activeHttpBaseUrl = resolveCachedHttpBaseUrlForConnection(connection.httpBaseUrl, cached);

  if (
    activeAccessToken !== null &&
    !options?.signal?.aborted &&
    isExpiringWithinSkew(activeExpiresAtEpochMs, nowEpochMs)
  ) {
    const renewed = await refreshCustomDpopConnection(connection, {
      rejectedAccessToken: activeAccessToken,
      reason: "proactive",
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      nowMs: nowFn,
    });
    if (renewed !== null && !options?.signal?.aborted) {
      return {
        httpBaseUrl: renewed.httpBaseUrl ?? activeHttpBaseUrl,
        accessToken: renewed.accessToken,
        ...(renewed.expiresAtEpochMs !== undefined
          ? { expiresAtEpochMs: renewed.expiresAtEpochMs }
          : {}),
        refreshed: true,
      };
    }
  }

  return {
    httpBaseUrl: activeHttpBaseUrl,
    accessToken: activeAccessToken,
    ...(activeExpiresAtEpochMs !== undefined ? { expiresAtEpochMs: activeExpiresAtEpochMs } : {}),
    refreshed: false,
  };
}

export function buildCustomApiUrl(httpBaseUrl: string, pathname: string): string | null {
  const trimmedBase = httpBaseUrl.trim();
  if (trimmedBase.length === 0) return null;

  const normalizedPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  try {
    const parsed = new URL(trimmedBase);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const baseWithoutTrailingSlash = trimmedBase.replace(/\/+$/u, "");
    return `${baseWithoutTrailingSlash}${normalizedPath}`;
  } catch {
    return null;
  }
}

export function buildCustomAuthHeaders(
  connection: CustomServerConnection | null | undefined,
  options?: { readonly includeJsonContentType?: boolean | undefined },
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options?.includeJsonContentType ? { "Content-Type": "application/json" } : {}),
    ...connection?.headers,
  };

  if (connection?.authorizationHeader && connection.authorizationHeader.trim().length > 0) {
    headers.Authorization = connection.authorizationHeader.trim();
  } else if (connection?.dpop?.accessToken && connection.dpop.accessToken.trim().length > 0) {
    headers.Authorization = `DPoP ${connection.dpop.accessToken.trim()}`;
  } else if (connection?.bearerToken && connection.bearerToken.trim().length > 0) {
    headers.Authorization = `Bearer ${connection.bearerToken.trim()}`;
  }

  if (connection?.dpopProofHeader && connection.dpopProofHeader.trim().length > 0) {
    headers.DPoP = connection.dpopProofHeader.trim();
  }

  return headers;
}

function extractDpopAccessToken(
  connection: CustomServerConnection | null | undefined,
  headers: Readonly<Record<string, string>>,
): string | null {
  if (connection?.dpop) {
    const cached = readCachedCredentialForConnection(connection);
    if (cached !== null) {
      return cached.accessToken;
    }
  }
  const explicitToken = connection?.dpop?.accessToken.trim();
  if (explicitToken && explicitToken.length > 0) {
    return explicitToken;
  }
  const authHeader = headers.Authorization?.trim();
  if (!authHeader) return null;
  const match = /^DPoP\s+(.+)$/iu.exec(authHeader);
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

// Lazy runtime imports keep Node unit tests free of Expo native module side effects.
async function createMobileRuntimeDpopProof(input: {
  readonly method: CustomHttpMethod;
  readonly url: string;
  readonly accessToken: string;
}): Promise<string> {
  const [{ ManagedRelay }, { runtime }, EffectMod] = await Promise.all([
    import("@t3tools/client-runtime/relay"),
    import("../lib/runtime"),
    import("effect/Effect"),
  ]);
  return runtime.runPromise(
    EffectMod.gen(function* () {
      const signer = yield* ManagedRelay.ManagedRelayDpopSigner;
      return yield* signer.createProof({
        method: input.method,
        url: input.url,
        accessToken: input.accessToken,
      });
    }),
  );
}

export async function buildCustomRequestHeadersAsync(
  connection: CustomServerConnection | null | undefined,
  options: {
    readonly method: CustomHttpMethod;
    readonly url: string;
    readonly includeJsonContentType?: boolean | undefined;
    readonly accessTokenOverride?: string | undefined;
  },
): Promise<Record<string, string>> {
  const headers = buildCustomAuthHeaders(connection, {
    includeJsonContentType: options.includeJsonContentType,
  });

  const overrideToken = options.accessTokenOverride?.trim();
  if (overrideToken && overrideToken.length > 0) {
    headers.Authorization = `DPoP ${overrideToken}`;
    delete headers.DPoP;
  }

  const dpopAccessToken =
    overrideToken && overrideToken.length > 0
      ? overrideToken
      : extractDpopAccessToken(connection, headers);
  if (dpopAccessToken !== null) {
    const existingAuthToken = /^DPoP\s+(.+)$/iu
      .exec(headers.Authorization?.trim() ?? "")?.[1]
      ?.trim();
    if (existingAuthToken !== dpopAccessToken) {
      headers.Authorization = `DPoP ${dpopAccessToken}`;
      delete headers.DPoP;
    }
  }
  if (dpopAccessToken !== null && (!headers.DPoP || headers.DPoP.trim().length === 0)) {
    const createProof = connection?.createDpopProof ?? createMobileRuntimeDpopProof;
    headers.Authorization = `DPoP ${dpopAccessToken}`;
    headers.DPoP = await createProof({
      method: options.method,
      url: options.url,
      accessToken: dpopAccessToken,
    });
  }

  return headers;
}

const defaultRefresherFunctions = new WeakSet<CustomDpopTokenRefresher>();
const isCustomHttpError = Schema.is(CustomHttpError);
export { CustomHttpError, isCustomHttpError };

function nativeHeaders(headers: HeadersInit | undefined) {
  const names: Record<string, string> = {
    authorization: "Authorization",
    dpop: "DPoP",
    accept: "Accept",
    "content-type": "Content-Type",
  };
  return Object.fromEntries(
    Array.from(new Headers(headers), ([key, value]) => [names[key] ?? key, value]),
  );
}

async function makeMobileCustomClient(
  connection: CustomServerConnection,
  send: typeof fetch,
  nowMs?: () => number,
) {
  const target = toHttpTarget(connection);
  if (!connection.dpop) return Effect.runPromise(createCustomHttpClient(target, send));
  if (
    !connection.createDpopProof &&
    !connection.dpopProofHeader &&
    !defaultDpopTokenRefresherOverride &&
    (!connection.refreshDpopToken || defaultRefresherFunctions.has(connection.refreshDpopToken))
  ) {
    return withConnectionContext(createCustomHttpClient(target, send));
  }
  // Connection overrides are also used by native adapters and let callers supply their own proof.
  return Effect.runPromise(
    createCustomHttpClient(target, send, ({ method, url, rejectedAccessToken }) =>
      Effect.promise(async (signal) => {
        const credential =
          rejectedAccessToken === undefined
            ? await resolveCustomDpopRequestTarget(connection, { signal, nowMs })
            : await refreshCustomDpopConnection(connection, {
                signal,
                nowMs,
                rejectedAccessToken,
                reason: "unauthorized",
              });
        if (!credential?.accessToken) throw new Error("Credential renewal failed");
        const address = url(credential.httpBaseUrl ?? connection.httpBaseUrl);
        const headers = await buildCustomRequestHeadersAsync(connection, {
          method: method as CustomHttpMethod,
          url: address,
          accessTokenOverride: credential.accessToken,
        });
        return {
          url: address,
          authorization: {
            _tag: "Dpop" as const,
            accessToken: credential.accessToken,
            expiresAtEpochMs: credential.expiresAtEpochMs ?? Number.MAX_SAFE_INTEGER,
          },
          headers: { authorization: headers.Authorization, dpop: headers.DPoP },
        };
      }),
    ),
  );
}

export async function prepareMobileCustomRequest(
  connection: CustomServerConnection,
  pathname: string,
  headers?: HeadersInit,
) {
  const client = await makeMobileCustomClient(connection, globalThis.fetch);
  const prepared = await client.prepareRequest(pathname, "GET", headers);
  return { url: prepared.url, headers: nativeHeaders(prepared.headers) };
}

export async function fetchCustomApi(input: {
  readonly connection: CustomServerConnection;
  readonly pathname: string;
  readonly method: CustomHttpMethod;
  readonly includeJsonContentType?: boolean | undefined;
  readonly headers?: HeadersInit | undefined;
  readonly body?: BodyInit | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly nowMs?: (() => number) | undefined;
}): Promise<Response & { readonly diagnostics?: CustomHttpError }> {
  const resolvedLocalUrl = buildCustomApiUrl(input.connection.httpBaseUrl, input.pathname);
  if (
    resolvedLocalUrl !== null &&
    (resolvedLocalUrl === PHONE_LOCAL_HTTP_ORIGIN ||
      resolvedLocalUrl.startsWith(`${PHONE_LOCAL_HTTP_ORIGIN}/`))
  ) {
    const { handlePhoneLocalHttpRequest } = await import("./phoneLocal/phoneLocalHttpBridge");
    return handlePhoneLocalHttpRequest(resolvedLocalUrl, {
      method: input.method,
      ...(input.headers === undefined ? {} : { headers: input.headers }),
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  }
  const send = input.fetchImpl ?? globalThis.fetch;
  let failedResponse: Response | undefined;
  const client = await makeMobileCustomClient(
    input.connection,
    async (url, options) => {
      const response = await send(url, { ...options, headers: nativeHeaders(options?.headers) });
      if (input.signal?.aborted) {
        throw new CustomHttpError({ message: "Request cancelled", aborted: true });
      }
      if (response.ok) return response;
      failedResponse = response;
      return response.clone();
    },
    input.nowMs,
  );
  const headers = new Headers({
    Accept: "application/json",
    ...(input.includeJsonContentType ? { "Content-Type": "application/json" } : {}),
    ...input.connection.headers,
  });
  new Headers(input.headers).forEach((value, key) => headers.set(key, value));
  try {
    return await client.request(input.pathname, {
      method: input.method,
      headers,
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
    });
  } catch (error) {
    // Keep the response body for existing clients that decode status-specific payloads.
    if (failedResponse && isCustomHttpError(error) && error.status === failedResponse.status) {
      return Object.assign(failedResponse, { diagnostics: error });
    }
    throw error;
  }
}
