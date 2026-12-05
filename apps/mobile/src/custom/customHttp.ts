import type { AuthorizedRemoteHttpEnvironment } from "@t3tools/client-runtime/authorization";
import {
  DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS,
  type ConnectionAttemptError,
  type DirectDpopConnection,
  type PreparedConnection,
  type PreparedHttpAuthorization,
} from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";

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

interface RemoteEnvironmentAuthorizationLike {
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

// Lazy runtime imports keep Node unit tests free of Expo / Effect mobile runtime side effects.
async function refreshViaMobileConnectionRuntime(input: {
  readonly dpop: CustomDpopAuthorizationContext;
  readonly rejectedAccessToken: string;
  readonly fallbackHttpBaseUrl: string;
  readonly reason: CustomDpopRefreshReason;
}): Promise<CustomDpopRefreshResult | null> {
  try {
    const [
      { connectionAtomRuntime },
      { appAtomRegistry },
      Context,
      EffectMod,
      Option,
      { AsyncResult },
    ] = await Promise.all([
      import("../connection/runtime"),
      import("../state/atom-registry"),
      import("effect/Context"),
      import("effect/Effect"),
      import("effect/Option"),
      import("effect/reactivity"),
    ]);

    const runtimeResult = appAtomRegistry.get(connectionAtomRuntime);
    if (!AsyncResult.isSuccess(runtimeResult)) {
      return null;
    }

    // client-runtime does not export the service class directly; Effect services resolve by key.
    class RemoteEnvironmentAuthorizationRef extends Context.Service<
      RemoteEnvironmentAuthorizationRef,
      RemoteEnvironmentAuthorizationLike
      // @effect-diagnostics-next-line deterministicKeys:off
    >()("@t3tools/client-runtime/authorization/service/RemoteEnvironmentAuthorization") {}

    const remoteOption = await EffectMod.runPromise(
      EffectMod.serviceOption(RemoteEnvironmentAuthorizationRef).pipe(
        EffectMod.provide(runtimeResult.value),
      ),
    );
    if (Option.isNone(remoteOption)) {
      return null;
    }

    const remote = remoteOption.value;
    const rejectedForService =
      input.reason === "unauthorized" ? input.rejectedAccessToken : undefined;

    if (input.dpop.directConnection !== undefined) {
      const nextAuth = await EffectMod.runPromise(
        remote.authorizeDirectDpopHttp(input.dpop.directConnection, rejectedForService),
      );
      const nextToken = normalizeNonEmpty(nextAuth.accessToken);
      if (nextToken === null) return null;
      return {
        accessToken: nextToken,
        expiresAtEpochMs: nextAuth.expiresAtEpochMs,
        httpBaseUrl: input.dpop.directConnection.httpBaseUrl,
      };
    }

    if (input.dpop.environmentId !== undefined) {
      const nextEnv = await EffectMod.runPromise(
        remote.authorizeDpopHttp({
          expectedEnvironmentId: input.dpop.environmentId,
          ...(rejectedForService === undefined ? {} : { rejectedAccessToken: rejectedForService }),
        }),
      );
      const nextToken = normalizeNonEmpty(nextEnv.httpAuthorization.accessToken);
      if (nextToken === null) return null;
      const nextBaseUrl =
        input.dpop.targetTag === "RelayConnectionTarget"
          ? nextEnv.httpBaseUrl
          : input.fallbackHttpBaseUrl;
      return {
        accessToken: nextToken,
        expiresAtEpochMs: nextEnv.httpAuthorization.expiresAtEpochMs,
        httpBaseUrl: nextBaseUrl,
      };
    }

    return null;
  } catch {
    return null;
  }
}

async function persistDirectDpopCredentialFallback(input: {
  readonly connectionId: string;
  readonly accessToken: string;
  readonly expiresAtEpochMs: number;
}): Promise<void> {
  try {
    const [
      { connectionAtomRuntime },
      { appAtomRegistry },
      { CredentialStore, DpopConnectionCredential },
      EffectMod,
      Option,
      { AsyncResult },
    ] = await Promise.all([
      import("../connection/runtime"),
      import("../state/atom-registry"),
      import("@t3tools/client-runtime/connection"),
      import("effect/Effect"),
      import("effect/Option"),
      import("effect/reactivity"),
    ]);

    const runtimeResult = appAtomRegistry.get(connectionAtomRuntime);
    if (!AsyncResult.isSuccess(runtimeResult)) {
      return;
    }

    await EffectMod.runPromise(
      EffectMod.gen(function* () {
        const store = yield* EffectMod.serviceOption(CredentialStore.ConnectionCredentialStore);
        if (Option.isNone(store)) return;
        yield* store.value.put(
          input.connectionId,
          new DpopConnectionCredential({
            accessToken: input.accessToken,
            expiresAtEpochMs: input.expiresAtEpochMs,
          }),
        );
      }).pipe(EffectMod.provide(runtimeResult.value)),
    );
  } catch {
    // Best-effort fallback persistence; in-memory cache still preserves the rotated token.
  }
}

// Lazy runtime imports keep Node unit tests free of Expo / Effect mobile runtime side effects.
async function refreshMobileRuntimeDpopToken(input: {
  readonly dpop: CustomDpopAuthorizationContext;
  readonly rejectedAccessToken: string;
  readonly fallbackHttpBaseUrl: string;
  readonly reason?: CustomDpopRefreshReason | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<CustomDpopRefreshResult | null> {
  if (input.signal?.aborted) return null;
  const reason: CustomDpopRefreshReason = input.reason ?? "unauthorized";
  try {
    if (input.dpop.environmentId !== undefined) {
      const [{ appAtomRegistry }, { environmentSession }, Option] = await Promise.all([
        import("../state/atom-registry"),
        import("../state/session"),
        import("effect/Option"),
      ]);
      const latestPrepared = Option.getOrNull(
        appAtomRegistry.get(
          environmentSession.preparedConnectionValueAtom(input.dpop.environmentId),
        ),
      );
      if (
        latestPrepared?.httpAuthorization?._tag === "Dpop" &&
        latestPrepared.httpAuthorization.accessToken.trim().length > 0 &&
        latestPrepared.httpAuthorization.accessToken !== input.rejectedAccessToken &&
        !isExpiringWithinSkew(latestPrepared.httpAuthorization.expiresAtEpochMs, Date.now())
      ) {
        return {
          accessToken: latestPrepared.httpAuthorization.accessToken.trim(),
          expiresAtEpochMs: latestPrepared.httpAuthorization.expiresAtEpochMs,
          httpBaseUrl: latestPrepared.httpBaseUrl,
        };
      }
    }

    // Prefer RemoteEnvironmentAuthorization so direct & relay renewals reuse locks and persist credentials.
    const authorizedViaRuntime = await refreshViaMobileConnectionRuntime({
      dpop: input.dpop,
      rejectedAccessToken: input.rejectedAccessToken,
      fallbackHttpBaseUrl: input.fallbackHttpBaseUrl,
      reason,
    });
    if (authorizedViaRuntime !== null) {
      return authorizedViaRuntime;
    }

    // Relay connections renew through T3 Connect bootstrap rather than posting an access token to /oauth/token.
    if (
      input.dpop.directConnection === undefined &&
      input.dpop.targetTag === "RelayConnectionTarget"
    ) {
      return null;
    }

    const tokenBaseUrl = input.dpop.directConnection?.httpBaseUrl ?? input.fallbackHttpBaseUrl;
    const tokenEndpointUrl = buildCustomApiUrl(tokenBaseUrl, "/oauth/token");
    if (!tokenEndpointUrl) return null;

    const [
      { exchangeRemoteDpopAccessToken },
      { ManagedRelay },
      { AuthAccessTokenType },
      { runtime },
      EffectMod,
    ] = await Promise.all([
      import("@t3tools/client-runtime/authorization"),
      import("@t3tools/client-runtime/relay"),
      import("@t3tools/contracts"),
      import("../lib/runtime"),
      import("effect/Effect"),
    ]);

    const access = await runtime.runPromise(
      EffectMod.gen(function* () {
        const signer = yield* ManagedRelay.ManagedRelayDpopSigner;
        const dpopProof = yield* signer.createProof({
          method: "POST",
          url: tokenEndpointUrl,
        });
        return yield* exchangeRemoteDpopAccessToken({
          httpBaseUrl: tokenBaseUrl,
          credential: input.rejectedAccessToken,
          credentialType: AuthAccessTokenType,
          dpopProof,
        });
      }),
      input.signal ? { signal: input.signal } : undefined,
    );

    const renewedToken = normalizeNonEmpty(access.access_token);
    if (renewedToken === null) {
      return null;
    }
    const expiresInSeconds =
      typeof access.expires_in === "number" &&
      Number.isFinite(access.expires_in) &&
      access.expires_in > 0
        ? access.expires_in
        : undefined;
    const expiresAtEpochMs =
      expiresInSeconds !== undefined ? Date.now() + expiresInSeconds * 1_000 : undefined;

    if (input.dpop.directConnection !== undefined && expiresAtEpochMs !== undefined) {
      await persistDirectDpopCredentialFallback({
        connectionId: input.dpop.directConnection.connectionId,
        accessToken: renewedToken,
        expiresAtEpochMs,
      });
    }

    return {
      accessToken: renewedToken,
      ...(expiresAtEpochMs !== undefined ? { expiresAtEpochMs } : {}),
      httpBaseUrl: tokenBaseUrl,
    };
  } catch {
    return null;
  }
}

export function createDefaultMobileDpopRefresher(
  fallbackHttpBaseUrl: string,
): CustomDpopTokenRefresher {
  return (refreshInput) => {
    const refresher = defaultDpopTokenRefresherOverride ?? refreshMobileRuntimeDpopToken;
    return refresher({
      ...refreshInput,
      fallbackHttpBaseUrl,
    });
  };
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

function createTimeoutAbortError(timeoutMs: number): Error {
  const error = new Error(`请求超时（${timeoutMs}ms）`);
  error.name = "AbortError";
  return error;
}

function createAbortErrorFromSignal(signal: AbortSignal | undefined, timeoutMs: number): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) {
    return reason;
  }
  const error = new Error(
    typeof reason === "string" && reason.trim().length > 0
      ? reason.trim()
      : `请求已取消或超时（${timeoutMs}ms）`,
  );
  error.name = "AbortError";
  return error;
}

function createCombinedAbortSignal(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number,
): {
  readonly signal: AbortSignal | undefined;
  readonly didTimeout: () => boolean;
  readonly cleanup: () => void;
} {
  const hasTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;
  if (externalSignal?.aborted) {
    return {
      signal: externalSignal,
      didTimeout: () => false,
      cleanup: () => {},
    };
  }
  if (!hasTimeout) {
    return {
      signal: externalSignal,
      didTimeout: () => false,
      cleanup: () => {},
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(createTimeoutAbortError(timeoutMs));
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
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

export async function fetchCustomApi(input: {
  readonly connection: CustomServerConnection;
  readonly pathname: string;
  readonly method: CustomHttpMethod;
  readonly includeJsonContentType?: boolean | undefined;
  readonly body?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly nowMs?: (() => number) | undefined;
}): Promise<Response> {
  const effectiveTimeoutMs =
    input.timeoutMs === undefined ? DEFAULT_CUSTOM_API_TIMEOUT_MS : input.timeoutMs;
  const abortScope = createCombinedAbortSignal(input.signal, effectiveTimeoutMs);
  const requestSignal = abortScope.signal;

  try {
    const resolvedTarget = await resolveCustomDpopRequestTarget(input.connection, {
      signal: requestSignal,
      nowMs: input.nowMs,
    });
    if (abortScope.didTimeout()) {
      throw createAbortErrorFromSignal(requestSignal, effectiveTimeoutMs);
    }

    const initialUrl = buildCustomApiUrl(resolvedTarget.httpBaseUrl, input.pathname);
    if (!initialUrl) {
      throw new Error("服务端地址无效。");
    }

    const fetchImpl = input.fetchImpl ?? globalThis.fetch;
    const initialHeaders = await buildCustomRequestHeadersAsync(input.connection, {
      method: input.method,
      url: initialUrl,
      includeJsonContentType: input.includeJsonContentType,
      ...(resolvedTarget.accessToken !== null
        ? { accessTokenOverride: resolvedTarget.accessToken }
        : {}),
    });

    const firstResponse = await fetchImpl(initialUrl, {
      method: input.method,
      headers: initialHeaders,
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(requestSignal !== undefined ? { signal: requestSignal } : {}),
    });

    if (firstResponse.status !== 401 || !input.connection.dpop || requestSignal?.aborted) {
      return firstResponse;
    }

    const attemptedAccessToken = resolvedTarget.accessToken ?? input.connection.dpop.accessToken;
    const renewed = await refreshCustomDpopConnection(input.connection, {
      rejectedAccessToken: attemptedAccessToken,
      reason: "unauthorized",
      ...(requestSignal !== undefined ? { signal: requestSignal } : {}),
      nowMs: input.nowMs,
    });
    if (abortScope.didTimeout() || requestSignal?.aborted) {
      throw createAbortErrorFromSignal(requestSignal, effectiveTimeoutMs);
    }
    if (!renewed || renewed.accessToken.trim().length === 0) {
      return firstResponse;
    }

    const retryAccessToken = renewed.accessToken.trim();
    const retryBaseUrl =
      renewed.httpBaseUrl && renewed.httpBaseUrl.trim().length > 0
        ? renewed.httpBaseUrl
        : resolvedTarget.httpBaseUrl;
    const retryUrl = buildCustomApiUrl(retryBaseUrl, input.pathname) ?? initialUrl;
    const retryHeaders = await buildCustomRequestHeadersAsync(input.connection, {
      method: input.method,
      url: retryUrl,
      includeJsonContentType: input.includeJsonContentType,
      accessTokenOverride: retryAccessToken,
    });

    return await fetchImpl(retryUrl, {
      method: input.method,
      headers: retryHeaders,
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(requestSignal !== undefined ? { signal: requestSignal } : {}),
    });
  } finally {
    abortScope.cleanup();
  }
}
