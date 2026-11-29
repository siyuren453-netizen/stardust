import type { DirectDpopConnection, PreparedConnection } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";

export type CustomHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface CustomDpopAuthorizationContext {
  readonly accessToken: string;
  readonly environmentId?: EnvironmentId | undefined;
  readonly directConnection?: DirectDpopConnection | undefined;
  readonly targetTag?: PreparedConnection["target"]["_tag"] | undefined;
}

export type CustomDpopProofGenerator = (input: {
  readonly method: CustomHttpMethod;
  readonly url: string;
  readonly accessToken: string;
}) => Promise<string>;

export type CustomDpopTokenRefresher = (input: {
  readonly dpop: CustomDpopAuthorizationContext;
  readonly rejectedAccessToken: string;
}) => Promise<{ readonly accessToken: string; readonly httpBaseUrl?: string | undefined } | null>;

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
    return {
      httpBaseUrl: prepared.httpBaseUrl,
      authorizationHeader: `DPoP ${auth.accessToken}`,
      dpop: {
        accessToken: auth.accessToken,
        ...(prepared.environmentId !== undefined ? { environmentId: prepared.environmentId } : {}),
        ...(auth.directConnection !== undefined ? { directConnection: auth.directConnection } : {}),
        ...(prepared.target !== undefined ? { targetTag: prepared.target._tag } : {}),
      },
    };
  }
  return {
    httpBaseUrl: prepared.httpBaseUrl,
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
  const [{ ManagedRelay }, { runtime }, Effect] = await Promise.all([
    import("@t3tools/client-runtime/relay"),
    import("../lib/runtime"),
    import("effect/Effect"),
  ]);
  return runtime.runPromise(
    Effect.gen(function* () {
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
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<Response> {
  const initialUrl = buildCustomApiUrl(input.connection.httpBaseUrl, input.pathname);
  if (!initialUrl) {
    throw new Error("服务端地址无效。");
  }

  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const initialHeaders = await buildCustomRequestHeadersAsync(input.connection, {
    method: input.method,
    url: initialUrl,
    includeJsonContentType: input.includeJsonContentType,
  });

  const firstResponse = await fetchImpl(initialUrl, {
    method: input.method,
    headers: initialHeaders,
    ...(input.body !== undefined ? { body: input.body } : {}),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });

  if (
    firstResponse.status !== 401 ||
    !input.connection.dpop ||
    !input.connection.refreshDpopToken ||
    input.signal?.aborted
  ) {
    return firstResponse;
  }

  const renewed = await input.connection.refreshDpopToken({
    dpop: input.connection.dpop,
    rejectedAccessToken: input.connection.dpop.accessToken,
  });
  if (!renewed || renewed.accessToken.trim().length === 0) {
    return firstResponse;
  }

  const retryBaseUrl =
    renewed.httpBaseUrl && renewed.httpBaseUrl.trim().length > 0
      ? renewed.httpBaseUrl
      : input.connection.httpBaseUrl;
  const retryUrl = buildCustomApiUrl(retryBaseUrl, input.pathname) ?? initialUrl;
  const retryHeaders = await buildCustomRequestHeadersAsync(input.connection, {
    method: input.method,
    url: retryUrl,
    includeJsonContentType: input.includeJsonContentType,
    accessTokenOverride: renewed.accessToken,
  });

  return fetchImpl(retryUrl, {
    method: input.method,
    headers: retryHeaders,
    ...(input.body !== undefined ? { body: input.body } : {}),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });
}
