import {
  BearerConnectionTarget,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  __resetCustomHttpClientForTests,
  buildWebCustomApiUrl,
  buildWebCustomAuthHeaders,
  CustomHttpError,
  fetchWebCustomApi,
  resolveWebCustomApiTarget,
  type WebCustomApiTarget,
} from "./customHttpClient";

const ENV_PRIMARY = EnvironmentId.make("env-primary");
const ENV_BEARER = EnvironmentId.make("env-bearer");
const ENV_RELAY = EnvironmentId.make("env-relay");

function makePrimaryConnection(overrides: Partial<PreparedConnection> = {}): PreparedConnection {
  const target = new PrimaryConnectionTarget({
    environmentId: ENV_PRIMARY,
    label: "Local Desktop",
    httpBaseUrl: "http://127.0.0.1:3773",
    wsBaseUrl: "ws://127.0.0.1:3773",
  });
  return {
    environmentId: ENV_PRIMARY,
    label: "Local Desktop",
    httpBaseUrl: "http://127.0.0.1:3773",
    socketUrl: "ws://127.0.0.1:3773/ws",
    httpAuthorization: null,
    target,
    ...overrides,
  };
}

function makeBearerConnection(overrides: Partial<PreparedConnection> = {}): PreparedConnection {
  const target = new BearerConnectionTarget({
    environmentId: ENV_BEARER,
    label: "LAN Host",
    connectionId: "conn-bearer-1",
  });
  return {
    environmentId: ENV_BEARER,
    label: "LAN Host",
    httpBaseUrl: "https://lan.example.test:3773",
    socketUrl: "wss://lan.example.test:3773/ws",
    httpAuthorization: { _tag: "Bearer", token: "bearer-secret-token" },
    target,
    ...overrides,
  };
}

function makeRelayConnection(overrides: Partial<PreparedConnection> = {}): PreparedConnection {
  const target = new RelayConnectionTarget({
    environmentId: ENV_RELAY,
    label: "Cloud Relay Host",
  });
  return {
    environmentId: ENV_RELAY,
    label: "Cloud Relay Host",
    httpBaseUrl: "https://env-relay.connect.t3.codes",
    socketUrl: "wss://env-relay.connect.t3.codes/ws",
    httpAuthorization: {
      _tag: "Dpop",
      accessToken: "dpop-access-token-1",
      expiresAtEpochMs: Date.parse("2026-12-31T00:00:00.000Z"),
    },
    target,
    ...overrides,
  };
}

describe("customHttpClient", () => {
  afterEach(() => {
    __resetCustomHttpClientForTests();
    vi.restoreAllMocks();
  });

  describe("buildWebCustomApiUrl", () => {
    it("resolves absolute multi-environment URLs while preserving query strings", () => {
      expect(
        buildWebCustomApiUrl(
          "/api/custom/swarm-boards?limit=20&activeOnly=1",
          "https://env-relay.connect.t3.codes",
        ),
      ).toBe("https://env-relay.connect.t3.codes/api/custom/swarm-boards?limit=20&activeOnly=1");

      expect(
        buildWebCustomApiUrl(
          "/api/custom/translate",
          "http://127.0.0.1:3773/",
          "http://localhost:5173/",
        ),
      ).toBe("http://127.0.0.1:3773/api/custom/translate");
    });

    it("returns relative path unchanged when httpBaseUrl is missing or invalid", () => {
      expect(buildWebCustomApiUrl("/api/custom/swarm-native/ticket", null)).toBe(
        "/api/custom/swarm-native/ticket",
      );
      expect(buildWebCustomApiUrl("/api/custom/swarm-native/ticket", "   ")).toBe(
        "/api/custom/swarm-native/ticket",
      );
      expect(
        buildWebCustomApiUrl("/api/custom/swarm-native/ticket", "http://[invalid", "not-a-url"),
      ).toBe("/api/custom/swarm-native/ticket");
    });
  });

  describe("resolveWebCustomApiTarget", () => {
    it("resolves explicit environmentId independently from the primary environment", () => {
      const connections = new Map<EnvironmentId, PreparedConnection>([
        [ENV_PRIMARY, makePrimaryConnection()],
        [ENV_BEARER, makeBearerConnection()],
        [ENV_RELAY, makeRelayConnection()],
      ]);
      const readPrimaryEnvId = () => ENV_PRIMARY;
      const readConnection = (id: EnvironmentId) => connections.get(id) ?? null;

      const defaultTarget = resolveWebCustomApiTarget(undefined, {
        readPrimaryEnvId,
        readConnection,
      });
      expect(defaultTarget.environmentId).toBe(ENV_PRIMARY);
      expect(defaultTarget.httpBaseUrl).toBe("http://127.0.0.1:3773");
      expect(defaultTarget.isPrimaryTarget).toBe(true);

      const relayTarget = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId,
        readConnection,
      });
      expect(relayTarget.environmentId).toBe(ENV_RELAY);
      expect(relayTarget.httpBaseUrl).toBe("https://env-relay.connect.t3.codes");
      expect(relayTarget.httpAuthorization?._tag).toBe("Dpop");
      expect(relayTarget.isPrimaryTarget).toBe(false);

      const bearerTarget = resolveWebCustomApiTarget(ENV_BEARER, {
        readPrimaryEnvId,
        readConnection,
      });
      expect(bearerTarget.environmentId).toBe(ENV_BEARER);
      expect(bearerTarget.httpBaseUrl).toBe("https://lan.example.test:3773");
      expect(bearerTarget.httpAuthorization?._tag).toBe("Bearer");
      expect(bearerTarget.isPrimaryTarget).toBe(false);
    });

    it("does not mark a disconnected non-primary environment as primary", () => {
      const target = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => null,
      });
      expect(target.environmentId).toBe(ENV_RELAY);
      expect(target.connection).toBeNull();
      expect(target.httpBaseUrl).toBeNull();
      expect(target.isPrimaryTarget).toBe(false);
    });
  });

  describe("buildWebCustomAuthHeaders", () => {
    it("builds Bearer headers with credentials omitted and normalizes conflicting auth casing", async () => {
      const target = resolveWebCustomApiTarget(ENV_BEARER, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => makeBearerConnection(),
      });

      const result = await buildWebCustomAuthHeaders(
        target,
        "POST",
        "https://lan.example.test:3773/api/custom/translate",
        {
          extraHeaders: {
            Accept: "application/json",
            authorization: "stale-header",
            dpop: "stale-proof",
          },
        },
      );

      expect(result.authKind).toBe("bearer");
      expect(result.credentials).toBe("omit");
      expect(result.headers).toEqual({
        Accept: "application/json",
        Authorization: "Bearer bearer-secret-token",
      });
    });

    it("builds DPoP Authorization and DPoP proof headers for remote relay connections", async () => {
      const target = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => makeRelayConnection(),
      });
      const proofSpy = vi.fn(async () => "signed-dpop-jwt");

      const result = await buildWebCustomAuthHeaders(
        target,
        "post",
        "/api/custom/swarm-native/ticket",
        {
          fallbackOrigin: "https://env-relay.connect.t3.codes",
          extraHeaders: new Headers({ Accept: "application/json" }),
          createDpopProof: proofSpy,
        },
      );

      expect(proofSpy).toHaveBeenCalledWith({
        method: "POST",
        url: "https://env-relay.connect.t3.codes/api/custom/swarm-native/ticket",
        accessToken: "dpop-access-token-1",
      });
      expect(result.authKind).toBe("dpop");
      expect(result.credentials).toBe("omit");
      expect(result.headers.Authorization).toBe("DPoP dpop-access-token-1");
      expect(result.headers.DPoP).toBe("signed-dpop-jwt");
      expect(result.headers.accept).toBe("application/json");
    });

    it("omits the DPoP header cleanly if proof signing fails while retaining DPoP authorization", async () => {
      const target = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => makeRelayConnection(),
      });

      const result = await buildWebCustomAuthHeaders(
        target,
        "GET",
        "https://env-relay.connect.t3.codes/api/custom/swarm-boards",
        {
          createDpopProof: async () => null,
        },
      );

      expect(result.authKind).toBe("dpop");
      expect(result.credentials).toBe("omit");
      expect(result.headers.Authorization).toBe("DPoP dpop-access-token-1");
      expect(result.headers.DPoP).toBeUndefined();
    });

    it("uses desktop primary bearer token only for primary targets and never leaks it to remote targets", async () => {
      const desktopTokenReader = vi.fn(async () => "desktop-primary-token");

      const primaryTarget = resolveWebCustomApiTarget(ENV_PRIMARY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => makePrimaryConnection(),
      });
      const primaryAuth = await buildWebCustomAuthHeaders(
        primaryTarget,
        "GET",
        "http://127.0.0.1:3773/api/custom/bark-push/config",
        {
          hasDesktopBridge: true,
          readDesktopBearerToken: desktopTokenReader,
        },
      );
      expect(primaryAuth.authKind).toBe("desktop-bearer");
      expect(primaryAuth.credentials).toBe("omit");
      expect(primaryAuth.headers.Authorization).toBe("Bearer desktop-primary-token");
      expect(desktopTokenReader).toHaveBeenCalledTimes(1);

      const disconnectedRemoteTarget = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => null,
      });
      const remoteAuth = await buildWebCustomAuthHeaders(
        disconnectedRemoteTarget,
        "GET",
        "/api/custom/bark-push/config",
        {
          hasDesktopBridge: true,
          readDesktopBearerToken: desktopTokenReader,
        },
      );
      expect(remoteAuth.authKind).toBe("cookie");
      expect(remoteAuth.credentials).toBe("include");
      expect(remoteAuth.headers.Authorization).toBeUndefined();
      expect(desktopTokenReader).toHaveBeenCalledTimes(1);
    });
  });

  describe("fetchWebCustomApi", () => {
    it("preserves structured HTTP diagnostics after an unsuccessful DPoP refresh", async () => {
      const target = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => makeRelayConnection(),
      });
      const fetchImpl = vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ error: { message: "Proof rejected", code: "auth" } }), {
            status: 401,
            headers: { "x-t3-trace-id": "trace-example", "x-dpop-failure-reason": "invalid_proof" },
          }),
      );
      const refreshDpopTarget = vi.fn(async () => null);
      const result = fetchWebCustomApi("/api/custom/events", {
        target,
        fetchImpl,
        createDpopProof: async () => "proof",
        refreshDpopTarget,
        nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
        throwOnHttpError: true,
      });

      await expect(result).rejects.toBeInstanceOf(CustomHttpError);
      await expect(result).rejects.toMatchObject({
        message: "Proof rejected",
        code: "auth",
        status: 401,
        traceId: "trace-example",
        dpopFailureReason: "invalid_proof",
        aborted: false,
        timedOut: false,
      });
      expect(refreshDpopTarget).toHaveBeenCalledOnce();
      expect(fetchImpl).toHaveBeenCalledOnce();
    });

    it("reports caller cancellation and timeout separately and aborts the underlying fetch", async () => {
      for (const timedOut of [false, true]) {
        const controller = new AbortController();
        let notifyStarted!: () => void;
        const started = new Promise<void>((resolve) => {
          notifyStarted = resolve;
        });
        let fetchSignal: AbortSignal | null | undefined;
        const response = fetchWebCustomApi("/api/custom/events", {
          signal: controller.signal,
          timeoutMs: timedOut ? 100 : 0,
          fetchImpl: (_input, init) => {
            fetchSignal = init?.signal;
            notifyStarted();
            return new Promise<Response>(() => {});
          },
        });
        const rejected = expect(response).rejects.toMatchObject({ aborted: true, timedOut });
        await started;
        if (!timedOut) controller.abort();
        await rejected;
        expect(fetchSignal?.aborted).toBe(true);
      }
    });
    it("routes multi-environment requests to each environment's base URL and auth scheme", async () => {
      const connections = new Map<EnvironmentId, PreparedConnection>([
        [ENV_BEARER, makeBearerConnection()],
        [ENV_RELAY, makeRelayConnection()],
      ]);
      const calls: Array<{
        readonly url: string;
        readonly headers: Record<string, string>;
        readonly credentials: RequestCredentials | undefined;
      }> = [];
      const fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
        calls.push({
          url: String(input),
          headers: (init?.headers ?? {}) as Record<string, string>,
          credentials: init?.credentials,
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      });

      await fetchWebCustomApi("/api/custom/subagent-archives", {
        method: "GET",
        environmentId: ENV_BEARER,
        headers: { Accept: "application/json" },
        fetchImpl: fetchSpy,
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: (id) => connections.get(id) ?? null,
      });

      await fetchWebCustomApi("/api/custom/subagent-archives", {
        method: "GET",
        environmentId: ENV_RELAY,
        headers: { Accept: "application/json" },
        fetchImpl: fetchSpy,
        nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
        createDpopProof: async ({ url, accessToken }) => `proof(${url}|${accessToken})`,
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: (id) => connections.get(id) ?? null,
      });

      expect(calls).toEqual([
        {
          url: "https://lan.example.test:3773/api/custom/subagent-archives",
          headers: {
            Accept: "application/json",
            Authorization: "Bearer bearer-secret-token",
          },
          credentials: "omit",
        },
        {
          url: "https://env-relay.connect.t3.codes/api/custom/subagent-archives",
          headers: {
            Accept: "application/json",
            Authorization: "DPoP dpop-access-token-1",
            DPoP: "proof(https://env-relay.connect.t3.codes/api/custom/subagent-archives|dpop-access-token-1)",
          },
          credentials: "omit",
        },
      ]);
    });

    it("refreshes the DPoP token and replays once with a fresh proof on HTTP 401", async () => {
      const relayTarget = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => makeRelayConnection(),
      });
      const seenRequests: Array<{
        readonly url: string;
        readonly auth: string | undefined;
        readonly dpop: string | undefined;
        readonly body: BodyInit | null | undefined;
      }> = [];
      const fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenRequests.push({
          url: String(input),
          auth: headers.Authorization,
          dpop: headers.DPoP,
          body: init?.body,
        });
        if (seenRequests.length === 1) {
          return new Response(JSON.stringify({ error: "expired" }), { status: 401 });
        }
        return new Response(JSON.stringify({ ok: true, translatedText: "你好" }), { status: 200 });
      });
      const refreshSpy = vi.fn(
        async (
          target: WebCustomApiTarget,
          rejectedAccessToken?: string,
        ): Promise<WebCustomApiTarget | null> => {
          expect(rejectedAccessToken).toBe("dpop-access-token-1");
          return {
            ...target,
            httpBaseUrl: "https://env-relay-renewed.connect.t3.codes",
            httpAuthorization: {
              _tag: "Dpop",
              accessToken: "dpop-access-token-2",
              expiresAtEpochMs: Date.parse("2026-12-31T01:00:00.000Z"),
            },
          };
        },
      );

      const response = await fetchWebCustomApi("/api/custom/translate", {
        method: "POST",
        target: relayTarget,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "hello" }),
        fetchImpl: fetchSpy,
        nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
        createDpopProof: async ({ method, url, accessToken }) => `${method}:${url}:${accessToken}`,
        refreshDpopTarget: refreshSpy,
      });

      expect(response.status).toBe(200);
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(seenRequests).toEqual([
        {
          url: "https://env-relay.connect.t3.codes/api/custom/translate",
          auth: "DPoP dpop-access-token-1",
          dpop: "POST:https://env-relay.connect.t3.codes/api/custom/translate:dpop-access-token-1",
          body: JSON.stringify({ text: "hello" }),
        },
        {
          url: "https://env-relay-renewed.connect.t3.codes/api/custom/translate",
          auth: "DPoP dpop-access-token-2",
          dpop: "POST:https://env-relay-renewed.connect.t3.codes/api/custom/translate:dpop-access-token-2",
          body: JSON.stringify({ text: "hello" }),
        },
      ]);
    });

    it("proactively refreshes near-expiry DPoP credentials before the first request", async () => {
      const expiringConnection = makeRelayConnection({
        httpAuthorization: {
          _tag: "Dpop",
          accessToken: "expiring-token",
          expiresAtEpochMs: Date.parse("2026-11-30T00:00:30.000Z"),
        },
      });
      const target = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => expiringConnection,
      });
      const refreshSpy = vi.fn(
        async (
          current: WebCustomApiTarget,
          rejectedAccessToken?: string,
        ): Promise<WebCustomApiTarget | null> => {
          expect(rejectedAccessToken).toBeUndefined();
          return {
            ...current,
            httpAuthorization: {
              _tag: "Dpop",
              accessToken: "fresh-token",
              expiresAtEpochMs: Date.parse("2026-11-30T01:00:00.000Z"),
            },
          };
        },
      );
      const fetchSpy = vi.fn<typeof fetch>(async (_input, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        expect(headers.Authorization).toBe("DPoP fresh-token");
        expect(headers.DPoP).toBe("proof:fresh-token");
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      });

      const response = await fetchWebCustomApi("/api/custom/web-push/config", {
        method: "GET",
        target,
        fetchImpl: fetchSpy,
        nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
        createDpopProof: async ({ accessToken }) => `proof:${accessToken}`,
        refreshDpopTarget: refreshSpy,
      });

      expect(response.status).toBe(200);
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("does not loop when the replayed DPoP request also returns 401", async () => {
      const target = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => makeRelayConnection(),
      });
      const fetchSpy = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
      const refreshSpy = vi.fn(async (current: WebCustomApiTarget) => ({
        ...current,
        httpAuthorization: {
          _tag: "Dpop" as const,
          accessToken: "dpop-access-token-2",
          expiresAtEpochMs: Date.parse("2026-12-31T01:00:00.000Z"),
        },
      }));

      const response = await fetchWebCustomApi("/api/custom/scan-models", {
        method: "POST",
        target,
        fetchImpl: fetchSpy,
        nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
        createDpopProof: async ({ accessToken }) => `proof:${accessToken}`,
        refreshDpopTarget: refreshSpy,
      });

      expect(response.status).toBe(401);
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("does not trigger DPoP refresh on Bearer 401 or when retryOnUnauthorized is false", async () => {
      const refreshSpy = vi.fn(async () => null);
      const bearerFetchSpy = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
      const bearerTarget = resolveWebCustomApiTarget(ENV_BEARER, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => makeBearerConnection(),
      });

      const bearerResponse = await fetchWebCustomApi("/api/custom/bark-push/config", {
        method: "GET",
        target: bearerTarget,
        fetchImpl: bearerFetchSpy,
        refreshDpopTarget: refreshSpy,
      });
      expect(bearerResponse.status).toBe(401);
      expect(bearerFetchSpy).toHaveBeenCalledTimes(1);
      expect(refreshSpy).not.toHaveBeenCalled();

      const dpopFetchSpy = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
      const dpopTarget = resolveWebCustomApiTarget(ENV_RELAY, {
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: () => makeRelayConnection(),
      });
      const dpopResponse = await fetchWebCustomApi("/api/custom/bark-push/config", {
        method: "GET",
        target: dpopTarget,
        retryOnUnauthorized: false,
        fetchImpl: dpopFetchSpy,
        nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
        createDpopProof: async ({ accessToken }) => `proof:${accessToken}`,
        refreshDpopTarget: refreshSpy,
      });
      expect(dpopResponse.status).toBe(401);
      expect(dpopFetchSpy).toHaveBeenCalledTimes(1);
      expect(refreshSpy).not.toHaveBeenCalled();
    });
  });
});
