import type { PreparedConnection } from "@t3tools/client-runtime/connection";

export interface CustomServerConnection {
  readonly httpBaseUrl: string;
  readonly bearerToken?: string | null | undefined;
  readonly authorizationHeader?: string | null | undefined;
  readonly dpopProofHeader?: string | null | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

export function resolveCustomServerConnectionFromPrepared(
  prepared: Pick<PreparedConnection, "httpBaseUrl" | "httpAuthorization"> | null | undefined,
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
  } else if (connection?.bearerToken && connection.bearerToken.trim().length > 0) {
    headers.Authorization = `Bearer ${connection.bearerToken.trim()}`;
  }

  if (connection?.dpopProofHeader && connection.dpopProofHeader.trim().length > 0) {
    headers.DPoP = connection.dpopProofHeader.trim();
  }

  return headers;
}
