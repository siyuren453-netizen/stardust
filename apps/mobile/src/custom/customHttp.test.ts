import * as NodeCrypto from "node:crypto";

import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import { verifyDpopProof } from "@t3tools/shared/dpop";
import { normalizeDpopHtu } from "@t3tools/shared/dpopCommon";

import {
  DEFAULT_CUSTOM_API_TIMEOUT_MS,
  MOBILE_DPOP_PROACTIVE_REFRESH_SKEW_MS,
  __resetCustomHttpAuthCacheForTests,
  __setDefaultDpopTokenRefresherForTests,
  fetchCustomApi,
  resolveCustomServerConnectionFromPrepared,
  type CustomDpopProofGenerator,
  type CustomServerConnection,
} from "./customHttp";

const ENV_ID = EnvironmentId.make("env-mobile-dpop-test");
const FIXED_EPOCH_MS = Date.parse("2026-11-30T03:00:00.000Z");
const FIXED_EPOCH_SECONDS = Math.floor(FIXED_EPOCH_MS / 1_000);

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createTestDpopProofGenerator(): CustomDpopProofGenerator {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const publicJwk = publicKey.export({ format: "jwk" }) as {
    kty: "EC";
    crv: "P-256";
    x: string;
    y: string;
  };
  const encodeB64UrlJson = (value: unknown) =>
    Buffer.from(JSON.stringify(value), "utf8").toString("base64url");

  return async ({ method, url, accessToken }) => {
    const htu = normalizeDpopHtu(url);
    if (htu === null) {
      throw new Error("Invalid DPoP URL");
    }
    const header = encodeB64UrlJson({
      typ: "dpop+jwt",
      alg: "ES256",
      jwk: { kty: "EC", crv: "P-256", x: publicJwk.x, y: publicJwk.y },
    });
    const ath = NodeCrypto.createHash("sha256").update(accessToken, "utf8").digest("base64url");
    const payload = encodeB64UrlJson({
      htm: method.toUpperCase(),
      htu,
      jti: NodeCrypto.randomUUID(),
      iat: FIXED_EPOCH_SECONDS,
      ath,
    });
    const signature = NodeCrypto.sign("sha256", Buffer.from(`${header}.${payload}`, "utf8"), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    return `${header}.${payload}.${signature}`;
  };
}

afterEach(() => {
  __setDefaultDpopTokenRefresherForTests(null);
  __resetCustomHttpAuthCacheForTests();
});

describe("customHttp default mobile DPoP refresher", () => {
  it("retains the conflict body and the shared HTTP diagnostics", async () => {
    const payload = {
      error: { code: "version_conflict", dpopFailureReason: "expired" },
      version: 4,
    };
    const response = await fetchCustomApi({
      connection: { httpBaseUrl: "https://host.test", bearerToken: "session" },
      pathname: "/api/custom/group-rooms",
      method: "PUT",
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          Response.json(payload, { status: 409, headers: { "x-t3-trace-id": "trace-1" } }),
        ),
    });

    expect(response.diagnostics).toMatchObject({
      status: 409,
      traceId: "trace-1",
      code: "version_conflict",
      dpopFailureReason: "expired",
      aborted: false,
      timedOut: false,
    });
    expect(await response.json()).toEqual(payload);
  });

  it("attaches a default refreshDpopToken callback on resolved DPoP connections without altering Bearer connections", () => {
    const dpopConn = resolveCustomServerConnectionFromPrepared({
      environmentId: ENV_ID,
      httpBaseUrl: "https://desktop.tail.ts.net",
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: "dpop-tok-initial",
        expiresAtEpochMs: FIXED_EPOCH_MS + 60_000,
      },
    });
    expect(dpopConn).not.toBeNull();
    expect(typeof dpopConn?.refreshDpopToken).toBe("function");
    expect(dpopConn).toEqual({
      httpBaseUrl: "https://desktop.tail.ts.net",
      authorizationHeader: "DPoP dpop-tok-initial",
      dpop: {
        accessToken: "dpop-tok-initial",
        environmentId: ENV_ID,
      },
    });

    const bearerConn = resolveCustomServerConnectionFromPrepared({
      httpBaseUrl: "http://192.168.1.20:3773",
      httpAuthorization: { _tag: "Bearer", token: "lan-bearer" },
    });
    expect(bearerConn).toEqual({
      httpBaseUrl: "http://192.168.1.20:3773",
      bearerToken: "lan-bearer",
    });
    expect(bearerConn?.refreshDpopToken).toBeUndefined();

    const plainConn = resolveCustomServerConnectionFromPrepared({
      httpBaseUrl: "http://127.0.0.1:3773",
      httpAuthorization: null,
    });
    expect(plainConn).toEqual({ httpBaseUrl: "http://127.0.0.1:3773" });
    expect(plainConn?.refreshDpopToken).toBeUndefined();
    expect(resolveCustomServerConnectionFromPrepared(null)).toBeNull();
  });

  it("refreshes expired DPoP tokens via the default refresher on 401 and replays with a fresh proof and updated base URL", async () => {
    const createDpopProof = createTestDpopProofGenerator();
    const defaultRefresher = vi.fn(async ({ rejectedAccessToken, dpop, fallbackHttpBaseUrl }) => {
      expect(rejectedAccessToken).toBe("expired-dpop-token");
      expect(dpop.environmentId).toBe(ENV_ID);
      expect(fallbackHttpBaseUrl).toBe("https://old-host.tail.ts.net");
      return {
        accessToken: "renewed-dpop-token",
        httpBaseUrl: "https://new-host.tail.ts.net",
      };
    });
    __setDefaultDpopTokenRefresherForTests(defaultRefresher);

    const prepared = resolveCustomServerConnectionFromPrepared({
      environmentId: ENV_ID,
      httpBaseUrl: "https://old-host.tail.ts.net",
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: "expired-dpop-token",
        expiresAtEpochMs: FIXED_EPOCH_MS + 10 * 60_000,
      },
    })!;

    // Shallow-copied connection without an explicit refreshDpopToken still uses the default refresher.
    const connection: CustomServerConnection = {
      ...prepared,
      createDpopProof,
    };

    const seenAttempts: Array<{
      readonly url: string;
      readonly token: string;
      readonly jti: string;
    }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = init?.headers as Record<string, string>;
      const token = headers.Authorization!.slice("DPoP ".length);
      const verified = verifyDpopProof({
        proof: headers.DPoP!,
        method: "POST",
        url,
        nowEpochSeconds: FIXED_EPOCH_SECONDS,
        expectedAccessToken: token,
      });
      expect(verified.ok).toBe(true);
      if (verified.ok) {
        seenAttempts.push({ url, token, jti: verified.jti });
      }
      if (seenAttempts.length === 1) {
        return makeJsonResponse({ ok: false, error: "token expired" }, 401);
      }
      return makeJsonResponse({ ok: true, translatedText: "翻译完成" }, 200);
    }) as unknown as typeof fetch;

    const response = await fetchCustomApi({
      connection,
      pathname: "/api/custom/translate",
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify({ mode: "machine", text: "Hello world" }),
      fetchImpl,
      nowMs: () => FIXED_EPOCH_MS,
    });

    expect(response.status).toBe(200);
    expect(defaultRefresher).toHaveBeenCalledTimes(1);
    expect(seenAttempts).toHaveLength(2);
    expect(seenAttempts[0]?.url).toBe("https://old-host.tail.ts.net/api/custom/translate");
    expect(seenAttempts[0]?.token).toBe("expired-dpop-token");
    expect(seenAttempts[1]?.url).toBe("https://new-host.tail.ts.net/api/custom/translate");
    expect(seenAttempts[1]?.token).toBe("renewed-dpop-token");
    expect(seenAttempts[0]?.jti).not.toBe(seenAttempts[1]?.jti);
  });

  it("keeps explicit refreshDpopToken overrides backwards compatible without invoking the default refresher", async () => {
    const createDpopProof = createTestDpopProofGenerator();
    const defaultRefresher = vi.fn(async () => ({ accessToken: "should-not-be-used" }));
    const customRefresher = vi.fn(async ({ rejectedAccessToken }) => {
      expect(rejectedAccessToken).toBe("stale-custom-token");
      return { accessToken: "custom-fresh-token" };
    });
    __setDefaultDpopTokenRefresherForTests(defaultRefresher);

    const prepared = resolveCustomServerConnectionFromPrepared({
      environmentId: ENV_ID,
      httpBaseUrl: "https://desktop.tail.ts.net",
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: "stale-custom-token",
        expiresAtEpochMs: FIXED_EPOCH_MS + 10 * 60_000,
      },
    })!;

    let attempt = 0;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      attempt += 1;
      const headers = init?.headers as Record<string, string>;
      if (attempt === 1) {
        return makeJsonResponse({ ok: false }, 401);
      }
      expect(headers.Authorization).toBe("DPoP custom-fresh-token");
      return makeJsonResponse({ ok: true }, 200);
    }) as unknown as typeof fetch;

    const response = await fetchCustomApi({
      connection: {
        ...prepared,
        createDpopProof,
        refreshDpopToken: customRefresher,
      },
      pathname: "/api/custom/swarm-boards",
      method: "GET",
      fetchImpl,
      nowMs: () => FIXED_EPOCH_MS,
    });

    expect(response.status).toBe(200);
    expect(customRefresher).toHaveBeenCalledTimes(1);
    expect(defaultRefresher).not.toHaveBeenCalled();
  });

  it("returns the original 401 response gracefully when refresh returns null, blank token, or throws", async () => {
    const createDpopProof = createTestDpopProofGenerator();
    const baseConnection: CustomServerConnection = {
      httpBaseUrl: "https://desktop.tail.ts.net",
      authorizationHeader: "DPoP expired-token",
      dpop: { accessToken: "expired-token", environmentId: ENV_ID },
      createDpopProof,
    };

    const cases: ReadonlyArray<{
      readonly label: string;
      readonly refresher: () => Promise<{ readonly accessToken: string } | null>;
    }> = [
      { label: "null result", refresher: async () => null },
      { label: "blank token", refresher: async () => ({ accessToken: "   " }) },
      {
        label: "thrown error",
        refresher: async () => {
          throw new Error("relay refresh unavailable");
        },
      },
    ];

    for (const testCase of cases) {
      const refresherSpy = vi.fn(testCase.refresher);
      __setDefaultDpopTokenRefresherForTests(refresherSpy);

      const fetchImpl = vi.fn(async () =>
        makeJsonResponse({ ok: false, error: testCase.label }, 401),
      ) as unknown as typeof fetch;

      const response = await fetchCustomApi({
        connection: baseConnection,
        pathname: "/api/custom/heavy-load-queue",
        method: "GET",
        fetchImpl,
      });

      expect(response.status).toBe(401);
      expect(refresherSpy).toHaveBeenCalledTimes(1);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("skips refresh for non-401 responses, Bearer connections, and aborted signals", async () => {
    const createDpopProof = createTestDpopProofGenerator();
    const defaultRefresher = vi.fn(async () => ({ accessToken: "unused" }));
    __setDefaultDpopTokenRefresherForTests(defaultRefresher);

    const dpopConn: CustomServerConnection = {
      httpBaseUrl: "https://desktop.tail.ts.net",
      authorizationHeader: "DPoP active-token",
      dpop: { accessToken: "active-token", environmentId: ENV_ID },
      createDpopProof,
    };

    const forbiddenRes = await fetchCustomApi({
      connection: dpopConn,
      pathname: "/api/custom/bark-push",
      method: "GET",
      fetchImpl: vi.fn(async () => makeJsonResponse({ ok: false }, 403)) as unknown as typeof fetch,
    });
    expect(forbiddenRes.status).toBe(403);
    expect(defaultRefresher).not.toHaveBeenCalled();

    const bearerRes = await fetchCustomApi({
      connection: { httpBaseUrl: "http://192.168.1.20:3773", bearerToken: "lan-token" },
      pathname: "/api/custom/bark-push",
      method: "GET",
      fetchImpl: vi.fn(async () => makeJsonResponse({ ok: false }, 401)) as unknown as typeof fetch,
    });
    expect(bearerRes.status).toBe(401);
    expect(defaultRefresher).not.toHaveBeenCalled();

    const controller = new AbortController();
    const abortedFetch = vi.fn(async () => {
      controller.abort();
      return makeJsonResponse({ ok: false }, 401);
    }) as unknown as typeof fetch;
    const abortedRes = fetchCustomApi({
      connection: dpopConn,
      pathname: "/api/custom/bark-push",
      method: "GET",
      signal: controller.signal,
      fetchImpl: abortedFetch,
    });
    await expect(abortedRes).rejects.toMatchObject({ aborted: true, timedOut: false });
    expect(defaultRefresher).not.toHaveBeenCalled();
  });

  it("proactively refreshes DPoP tokens within the 60s skew window before sending HTTP requests and caches the renewed token for subsequent polls", async () => {
    const createDpopProof = createTestDpopProofGenerator();
    let now = FIXED_EPOCH_MS;

    const defaultRefresher = vi.fn(async ({ rejectedAccessToken, reason }) => {
      expect(rejectedAccessToken).toBe("expiring-soon-token");
      expect(reason).toBe("proactive");
      return {
        accessToken: "proactive-fresh-token",
        expiresAtEpochMs: now + 10 * 60_000,
        httpBaseUrl: "https://relay-fresh.tail.ts.net",
      };
    });
    __setDefaultDpopTokenRefresherForTests(defaultRefresher);

    const prepared = resolveCustomServerConnectionFromPrepared({
      environmentId: ENV_ID,
      httpBaseUrl: "https://relay-old.tail.ts.net",
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: "expiring-soon-token",
        expiresAtEpochMs: now + MOBILE_DPOP_PROACTIVE_REFRESH_SKEW_MS - 5_000,
      },
    })!;
    const pollingConnection: CustomServerConnection = {
      ...prepared,
      createDpopProof,
    };

    const seen: Array<{ readonly url: string; readonly auth: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      seen.push({ url: String(input), auth: headers.Authorization ?? "" });
      return makeJsonResponse({ ok: true }, 200);
    }) as unknown as typeof fetch;

    const first = await fetchCustomApi({
      connection: pollingConnection,
      pathname: "/api/custom/system-metrics",
      method: "GET",
      fetchImpl,
      nowMs: () => now,
    });
    expect(first.status).toBe(200);
    expect(defaultRefresher).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([
      {
        url: "https://relay-fresh.tail.ts.net/api/custom/system-metrics",
        auth: "DPoP proactive-fresh-token",
      },
    ]);

    // Subsequent poll still holds the old prepared object in its closure; cache serves the renewed token directly.
    now += 2_000;
    const second = await fetchCustomApi({
      connection: pollingConnection,
      pathname: "/api/custom/system-metrics",
      method: "GET",
      fetchImpl,
      nowMs: () => now,
    });
    expect(second.status).toBe(200);
    expect(defaultRefresher).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual({
      url: "https://relay-fresh.tail.ts.net/api/custom/system-metrics",
      auth: "DPoP proactive-fresh-token",
    });
  });

  it("coalesces concurrent refreshes per connection with an in-flight lock and invalidates cached tokens if rejected with 401", async () => {
    const createDpopProof = createTestDpopProofGenerator();
    const now = FIXED_EPOCH_MS;

    let resolveRefresh!: (value: {
      readonly accessToken: string;
      readonly expiresAtEpochMs: number;
    }) => void;
    let refreshInvocation = 0;
    const refresher = vi.fn(async () => {
      refreshInvocation += 1;
      if (refreshInvocation === 1) {
        return await new Promise<{
          readonly accessToken: string;
          readonly expiresAtEpochMs: number;
        }>((resolve) => {
          resolveRefresh = resolve;
        });
      }
      return {
        accessToken: "recovered-token-3",
        expiresAtEpochMs: now + 15 * 60_000,
      };
    });
    __setDefaultDpopTokenRefresherForTests(refresher);

    const connection: CustomServerConnection = {
      ...resolveCustomServerConnectionFromPrepared({
        environmentId: ENV_ID,
        httpBaseUrl: "https://desktop.tail.ts.net",
        httpAuthorization: {
          _tag: "Dpop",
          accessToken: "near-expiry-token-1",
          expiresAtEpochMs: now + 10_000,
        },
      })!,
      createDpopProof,
    };

    const usedTokens: string[] = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const token = headers.Authorization!.slice("DPoP ".length);
      usedTokens.push(token);
      if (
        token === "rotated-token-2" &&
        usedTokens.filter((t) => t === "rotated-token-2").length > 3
      ) {
        return makeJsonResponse({ ok: false }, 401);
      }
      return makeJsonResponse({ ok: true }, 200);
    }) as unknown as typeof fetch;

    // Three concurrent poll requests hit expiry at the same time -> only ONE refresh runs.
    const pending = Promise.all([
      fetchCustomApi({
        connection,
        pathname: "/api/custom/system-metrics",
        method: "GET",
        fetchImpl,
        nowMs: () => now,
      }),
      fetchCustomApi({
        connection,
        pathname: "/api/custom/swarm-boards",
        method: "GET",
        fetchImpl,
        nowMs: () => now,
      }),
      fetchCustomApi({
        connection,
        pathname: "/api/custom/heavy-load-queue",
        method: "GET",
        fetchImpl,
        nowMs: () => now,
      }),
    ]);

    await vi.waitFor(() => {
      expect(refresher).toHaveBeenCalledTimes(1);
    });
    resolveRefresh({
      accessToken: "rotated-token-2",
      expiresAtEpochMs: now + 10 * 60_000,
    });

    const responses = await pending;
    expect(responses.every((res) => res.status === 200)).toBe(true);
    expect(refresher).toHaveBeenCalledTimes(1);
    expect(usedTokens).toEqual(["rotated-token-2", "rotated-token-2", "rotated-token-2"]);

    // If the cached token is later rejected by the server with 401, cache invalidates and re-rotates cleanly.
    const recovered = await fetchCustomApi({
      connection,
      pathname: "/api/custom/personal-sync",
      method: "GET",
      fetchImpl,
      nowMs: () => now,
    });
    expect(recovered.status).toBe(200);
    expect(refresher).toHaveBeenCalledTimes(2);
    expect(usedTokens.at(-1)).toBe("recovered-token-3");
  });

  it("honors a newer route httpBaseUrl after switching from remote to LAN instead of pinning stale cached base URLs", async () => {
    const createDpopProof = createTestDpopProofGenerator();
    const now = FIXED_EPOCH_MS;

    const refresher = vi.fn(async () => ({
      accessToken: "rotated-tailscale-token",
      expiresAtEpochMs: now + 15 * 60_000,
      httpBaseUrl: "https://desktop.tail.ts.net",
    }));
    __setDefaultDpopTokenRefresherForTests(refresher);

    const remoteConnection: CustomServerConnection = {
      ...resolveCustomServerConnectionFromPrepared({
        environmentId: ENV_ID,
        httpBaseUrl: "https://desktop.tail.ts.net",
        httpAuthorization: {
          _tag: "Dpop",
          accessToken: "initial-dpop-token",
          expiresAtEpochMs: now + 10_000,
        },
      })!,
      createDpopProof,
    };

    const requestedUrls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(url);
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("DPoP rotated-tailscale-token");
      return makeJsonResponse({ ok: true }, 200);
    }) as unknown as typeof fetch;

    const first = await fetchCustomApi({
      connection: remoteConnection,
      pathname: "/api/custom/file-transfer/items",
      method: "GET",
      fetchImpl,
      nowMs: () => now,
    });
    expect(first.status).toBe(200);
    expect(requestedUrls).toEqual(["https://desktop.tail.ts.net/api/custom/file-transfer/items"]);

    // Connection manager switches active route from Tailscale HTTPS to direct LAN.
    const lanConnection: CustomServerConnection = {
      ...resolveCustomServerConnectionFromPrepared({
        environmentId: ENV_ID,
        httpBaseUrl: "http://10.68.209.53:3773",
        httpAuthorization: {
          _tag: "Dpop",
          accessToken: "initial-dpop-token",
          expiresAtEpochMs: now + 10_000,
        },
      })!,
      createDpopProof,
    };

    const second = await fetchCustomApi({
      connection: lanConnection,
      pathname: "/api/custom/file-transfer/items",
      method: "GET",
      fetchImpl,
      nowMs: () => now + 5_000,
    });
    expect(second.status).toBe(200);
    expect(requestedUrls).toEqual([
      "https://desktop.tail.ts.net/api/custom/file-transfer/items",
      "http://10.68.209.53:3773/api/custom/file-transfer/items",
    ]);
  });

  it("enforces default and custom client timeouts, merges external abort signals, and forwards combined signals to 401 DPoP refresh", async () => {
    vi.useFakeTimers();
    try {
      const makeAbortAwareFetch = () =>
        vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
          return new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            if (signal?.aborted) {
              reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
              return;
            }
            signal?.addEventListener(
              "abort",
              () => {
                reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
              },
              { once: true },
            );
          });
        }) as unknown as typeof fetch;

      // 1. Default 15s timeout aborts a hung request.
      const defaultTimeoutPromise = fetchCustomApi({
        connection: { httpBaseUrl: "http://127.0.0.1:3773", bearerToken: "tok" },
        pathname: "/api/custom/ping",
        method: "GET",
        fetchImpl: makeAbortAwareFetch(),
      });
      const defaultTimeoutAssertion = expect(defaultTimeoutPromise).rejects.toMatchObject({
        aborted: true,
        timedOut: true,
      });
      await vi.advanceTimersByTimeAsync(DEFAULT_CUSTOM_API_TIMEOUT_MS);
      await defaultTimeoutAssertion;

      // 2. External signal aborts even before timeout expires.
      const external = new AbortController();
      const externalPromise = fetchCustomApi({
        connection: { httpBaseUrl: "http://127.0.0.1:3773", bearerToken: "tok" },
        pathname: "/api/custom/ping",
        method: "GET",
        timeoutMs: 30_000,
        signal: external.signal,
        fetchImpl: makeAbortAwareFetch(),
      });
      const externalAssertion = expect(externalPromise).rejects.toBeDefined();
      external.abort(new Error("caller-cancelled"));
      await externalAssertion;

      // 3. 401 refresh receives the combined signal and aborts when timeout expires mid-refresh.
      const createDpopProof = createTestDpopProofGenerator();
      let receivedRefreshSignal: AbortSignal | undefined;
      __setDefaultDpopTokenRefresherForTests(async ({ signal }) => {
        receivedRefreshSignal = signal;
        return new Promise((_resolve) => {
          // Intentionally hung refresh; timeout must unblock caller.
        });
      });
      const dpopConnection: CustomServerConnection = {
        httpBaseUrl: "https://desktop.tail.ts.net",
        authorizationHeader: "DPoP expired-tok",
        dpop: { accessToken: "expired-tok", environmentId: ENV_ID },
        createDpopProof,
      };
      const hungRefreshPromise = fetchCustomApi({
        connection: dpopConnection,
        pathname: "/api/custom/system-metrics",
        method: "GET",
        timeoutMs: 2_000,
        fetchImpl: vi.fn(async () =>
          makeJsonResponse({ ok: false }, 401),
        ) as unknown as typeof fetch,
      });
      const hungRefreshAssertion = expect(hungRefreshPromise).rejects.toMatchObject({
        aborted: true,
        timedOut: true,
      });
      await vi.advanceTimersByTimeAsync(2_000);
      await hungRefreshAssertion;
      expect(receivedRefreshSignal).toBeDefined();
      expect(receivedRefreshSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
