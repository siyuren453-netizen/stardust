import { DpopProof } from "@t3tools/client-runtime/relay";
import { WallArtifactList, type EnvironmentId, type WallArtifact } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { layer as dpopLayer, loadOrCreateProofKey } from "../cloud/dpop";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { uiText } from "../i18n";
import { readPreparedConnection } from "../state/session";

class ArtifactWallError extends Schema.TaggedError<ArtifactWallError>()("ArtifactWallError", {
  message: Schema.String,
}) {}

const decodeWallArtifactList = Schema.decodeUnknownSync(WallArtifactList);
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

type PreparedConnection = NonNullable<ReturnType<typeof readPreparedConnection>>;

let cachedDpopKeyPromise: Promise<DpopProof.DpopProofKey | null> | null = null;

async function loadBrowserDpopKey(): Promise<DpopProof.DpopProofKey | null> {
  if (!cachedDpopKeyPromise) {
    cachedDpopKeyPromise = Effect.runPromise(
      loadOrCreateProofKey().pipe(Effect.provide(dpopLayer)),
    ).catch(() => {
      cachedDpopKeyPromise = null;
      return null;
    });
  }
  return cachedDpopKeyPromise;
}

async function createDpopProofHeader(
  method: string,
  absoluteUrl: string,
  accessToken: string,
): Promise<string | null> {
  const key = await loadBrowserDpopKey();
  if (!key) return null;
  return Effect.runPromise(
    DpopProof.createProof({
      method,
      url: absoluteUrl,
      accessToken,
      key,
    }).pipe(Effect.provide(dpopLayer)),
  ).catch(() => null);
}

function parseArtifactWallOrigin(httpBaseUrl: string): URL | null {
  try {
    const url = new URL(httpBaseUrl, window.location.href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.pathname = "/";
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

function explicitBearerToken(connection: PreparedConnection): string | null {
  if (connection.httpAuthorization?._tag !== "Bearer") return null;
  const token = connection.httpAuthorization.token.trim();
  return token.length > 0 ? token : null;
}

function explicitDpopToken(connection: PreparedConnection): string | null {
  if (connection.httpAuthorization?._tag !== "Dpop") return null;
  const accessToken = connection.httpAuthorization.accessToken.trim();
  return accessToken.length > 0 ? accessToken : null;
}

function isSameOriginOrLoopback(origin: URL): boolean {
  return (
    origin.origin === window.location.origin ||
    LOOPBACK_HOSTNAMES.has(origin.hostname.toLowerCase())
  );
}

function canUseDesktopPrimaryBridge(connection: PreparedConnection): boolean {
  return connection.target._tag === "PrimaryConnectionTarget" && Boolean(window.desktopBridge);
}

function resolveArtifactWallOrigin(connection: PreparedConnection): string | null {
  const origin = parseArtifactWallOrigin(connection.httpBaseUrl);
  if (!origin) return null;
  if (connection.httpAuthorization !== null) {
    return explicitBearerToken(connection) !== null || explicitDpopToken(connection) !== null
      ? origin.href
      : null;
  }
  return isSameOriginOrLoopback(origin) || canUseDesktopPrimaryBridge(connection)
    ? origin.href
    : null;
}

async function listRequestInit(
  connection: PreparedConnection,
  requestUrl: URL,
): Promise<RequestInit> {
  const bearerToken = explicitBearerToken(connection);
  if (bearerToken !== null) {
    return { credentials: "omit", headers: { Authorization: `Bearer ${bearerToken}` } };
  }
  const dpopToken = explicitDpopToken(connection);
  if (dpopToken !== null) {
    const proof = await createDpopProofHeader("GET", requestUrl.href, dpopToken);
    if (!proof) {
      throw new ArtifactWallError({
        message: uiText("Couldn’t read local authorization. Reconnect and try again."),
      });
    }
    return {
      credentials: "omit",
      headers: {
        Authorization: `DPoP ${dpopToken}`,
        DPoP: proof,
      },
    };
  }
  // Primary HTTP calls use the same desktop bridge when the prepared session has no bearer.
  if (canUseDesktopPrimaryBridge(connection)) {
    let token: string | null;
    try {
      token = await readDesktopPrimaryBearerToken();
    } catch {
      throw new ArtifactWallError({
        message: uiText("Couldn’t read local authorization. Reconnect and try again."),
      });
    }
    if (!token)
      throw new ArtifactWallError({
        message: uiText("Local connection unauthorized. Reconnect and try again."),
      });
    return { credentials: "omit", headers: { Authorization: `Bearer ${token}` } };
  }
  return { credentials: "include" };
}

async function wallFetch(url: URL | string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    const crossOriginCookie =
      init.credentials === "include" &&
      new URL(url, window.location.href).origin !== window.location.origin;
    throw new ArtifactWallError({
      message: crossOriginCookie
        ? uiText(
            "This sign-in is unavailable across origins. Use a local connection and try again.",
          )
        : uiText("Couldn’t reach the artifact service. Try again."),
    });
  }
}

function artifactWallOrigin(environmentId: EnvironmentId): string | null {
  const connection = readPreparedConnection(environmentId);
  return connection ? resolveArtifactWallOrigin(connection) : null;
}
export function artifactFileUrl(environmentId: EnvironmentId, id: string): string | null {
  const origin = artifactWallOrigin(environmentId);
  return origin ? new URL(`/api/artifact-wall/file/${encodeURIComponent(id)}`, origin).href : null;
}
export async function loadWallArtifacts(
  environmentId: EnvironmentId,
  threadId: string,
  scope: "thread" | "project",
  signal: AbortSignal,
) {
  const connection = readPreparedConnection(environmentId);
  if (!connection)
    throw new ArtifactWallError({ message: uiText("Connection pending. Try again in a moment.") });
  const origin = resolveArtifactWallOrigin(connection);
  if (!origin)
    throw new ArtifactWallError({
      message:
        connection.httpAuthorization === null
          ? uiText(
              "This sign-in is unavailable across origins. Use a local connection and try again.",
            )
          : uiText("Local connection unauthorized. Reconnect and try again."),
    });
  const url = new URL("/api/artifact-wall/list", origin);
  url.searchParams.set("threadId", threadId);
  url.searchParams.set("scope", scope);
  const response = await wallFetch(url, { ...(await listRequestInit(connection, url)), signal });
  if (response.status === 401)
    throw new ArtifactWallError({
      message: uiText("Authorization expired. Reconnect and try again."),
    });
  if (response.status === 403)
    throw new ArtifactWallError({ message: uiText("This connection can’t read artifacts.") });
  if (!response.ok)
    throw new ArtifactWallError({ message: uiText("Couldn’t read artifacts. Try again.") });
  try {
    return decodeWallArtifactList(await response.json()).artifacts;
  } catch {
    throw new ArtifactWallError({ message: uiText("Couldn’t read artifact data. Try again.") });
  }
}

export async function fileFromArtifact(
  environmentId: EnvironmentId,
  artifact: WallArtifact,
): Promise<File> {
  const url = artifactFileUrl(environmentId, artifact.id);
  if (!url) throw new Error(uiText("This file is unavailable. Refresh artifacts."));
  // This route authenticates the collected, expiring capability ID (as images do).
  const response = await wallFetch(url, { credentials: "omit" });
  if (!response.ok) throw new Error(uiText("This file is unavailable. Refresh artifacts."));
  try {
    const blob = await response.blob();
    return new File([blob], artifact.name, { type: blob.type });
  } catch {
    throw new ArtifactWallError({ message: uiText("Couldn’t read the file. Try again.") });
  }
}
