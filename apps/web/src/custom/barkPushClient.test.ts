import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { fetchWebCustomApiMock, readPrimaryEnvironmentIdMock } = vi.hoisted(() => ({
  fetchWebCustomApiMock: vi.fn(),
  readPrimaryEnvironmentIdMock: vi.fn<() => EnvironmentId | null>(() => null),
}));

vi.mock("./customHttpClient", () => ({
  fetchWebCustomApi: fetchWebCustomApiMock,
}));

vi.mock("../state/environments", () => ({
  readPrimaryEnvironmentId: readPrimaryEnvironmentIdMock,
  usePrimaryEnvironmentId: () => readPrimaryEnvironmentIdMock(),
}));

import {
  __getBarkPushSnapshotForTests,
  __resetBarkPushClientForTests,
  __subscribeBarkPushConfigForTests,
  refreshBarkPushConfig,
  saveBarkPushConfig,
} from "./barkPushClient";

const ENV_A = EnvironmentId.make("env-bark-a");
const ENV_B = EnvironmentId.make("env-bark-b");

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function subscribeAndWaitSettled(environmentId?: EnvironmentId | null): {
  readonly unsubscribe: () => void;
  readonly settled: Promise<void>;
} {
  let resolveSettled!: () => void;
  const settled = new Promise<void>((resolve) => {
    resolveSettled = resolve;
  });
  const unsubscribe = __subscribeBarkPushConfigForTests(environmentId, () => {
    if (!__getBarkPushSnapshotForTests(environmentId).loading) {
      resolveSettled();
    }
  });
  if (!__getBarkPushSnapshotForTests(environmentId).loading) {
    resolveSettled();
  }
  return { unsubscribe, settled };
}

function makeConfigResponse(
  overrides: Partial<{
    readonly enabled: boolean;
    readonly configured: boolean;
    readonly serverUrl: string;
    readonly maskedUrl: string;
    readonly updatedAt: string;
  }> = {},
): Response {
  return new Response(
    JSON.stringify({
      ok: true,
      enabled: true,
      configured: true,
      serverUrl: "https://api.day.app/device-a",
      maskedUrl: "https://api.day.app/dev***",
      updatedAt: "2026-11-30T00:00:00.000Z",
      ...overrides,
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

describe("barkPushClient", () => {
  const unsubscribers: Array<() => void> = [];

  beforeEach(() => {
    __resetBarkPushClientForTests();
    fetchWebCustomApiMock.mockReset();
    readPrimaryEnvironmentIdMock.mockReset();
    readPrimaryEnvironmentIdMock.mockReturnValue(ENV_A);
  });

  afterEach(() => {
    for (const unsubscribe of unsubscribers.splice(0)) {
      unsubscribe();
    }
    __resetBarkPushClientForTests();
    vi.restoreAllMocks();
  });

  it("retries automatically on re-entry after initial load failure and stops refetching once loaded", async () => {
    fetchWebCustomApiMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, error: "Server restarting" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        makeConfigResponse({
          enabled: true,
          serverUrl: "https://api.day.app/recovered-key",
        }),
      );

    const first = subscribeAndWaitSettled(ENV_A);
    await first.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(1);
    expect(__getBarkPushSnapshotForTests(ENV_A)).toMatchObject({
      loading: false,
      loaded: true,
      loadError: "Server restarting",
      config: { enabled: false, serverUrl: "" },
    });

    first.unsubscribe();

    const second = subscribeAndWaitSettled(ENV_A);
    await second.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(2);
    expect(__getBarkPushSnapshotForTests(ENV_A)).toMatchObject({
      loading: false,
      loaded: true,
      loadError: null,
      config: {
        enabled: true,
        serverUrl: "https://api.day.app/recovered-key",
      },
    });

    second.unsubscribe();

    const third = subscribeAndWaitSettled(ENV_A);
    unsubscribers.push(third.unsubscribe);
    await third.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(2);
  });

  it("recovers from load failure and clears loadError when refreshBarkPushConfig is called manually", async () => {
    fetchWebCustomApiMock.mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce(
      makeConfigResponse({
        enabled: true,
        serverUrl: "https://api.day.app/manual-retry",
      }),
    );

    const firstResult = await refreshBarkPushConfig(ENV_A);
    expect(firstResult.ok).toBe(false);
    expect(__getBarkPushSnapshotForTests(ENV_A).loadError).not.toBeNull();

    const retryResult = await refreshBarkPushConfig(ENV_A);
    expect(retryResult.ok).toBe(true);
    expect(__getBarkPushSnapshotForTests(ENV_A)).toMatchObject({
      loading: false,
      loaded: true,
      loadError: null,
      config: {
        enabled: true,
        serverUrl: "https://api.day.app/manual-retry",
      },
    });
  });

  it("re-fetches when switching explicit or active environments and isolates per-environment state", async () => {
    fetchWebCustomApiMock.mockImplementation(
      async (_path: string, options?: { readonly environmentId?: EnvironmentId | null }) => {
        if (options?.environmentId === ENV_A) {
          return makeConfigResponse({
            enabled: true,
            serverUrl: "https://api.day.app/env-a-key",
          });
        }
        return new Response(JSON.stringify({ ok: false, error: "Remote env unreachable" }), {
          status: 502,
          headers: { "Content-Type": "application/json" },
        });
      },
    );

    const envASub = subscribeAndWaitSettled(undefined);
    unsubscribers.push(envASub.unsubscribe);
    await envASub.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(1);
    expect(__getBarkPushSnapshotForTests(ENV_A)).toMatchObject({
      loadError: null,
      config: { enabled: true, serverUrl: "https://api.day.app/env-a-key" },
    });

    readPrimaryEnvironmentIdMock.mockReturnValue(ENV_B);
    const envBSub = subscribeAndWaitSettled(undefined);
    unsubscribers.push(envBSub.unsubscribe);
    await envBSub.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(2);
    expect(__getBarkPushSnapshotForTests(ENV_B)).toMatchObject({
      loaded: true,
      loadError: "Remote env unreachable",
      config: { enabled: false, serverUrl: "" },
    });
    expect(__getBarkPushSnapshotForTests(ENV_A)).toMatchObject({
      loadError: null,
      config: { enabled: true, serverUrl: "https://api.day.app/env-a-key" },
    });
  });

  it("deduplicates concurrent in-flight requests for the same environment while isolating other environments", async () => {
    const envADeferred = createDeferred<Response>();
    const envBDeferred = createDeferred<Response>();

    fetchWebCustomApiMock.mockImplementation(
      async (_path: string, options?: { readonly environmentId?: EnvironmentId | null }) => {
        if (options?.environmentId === ENV_A) {
          return envADeferred.promise;
        }
        return envBDeferred.promise;
      },
    );

    const reqA1 = refreshBarkPushConfig(ENV_A);
    const reqA2 = refreshBarkPushConfig(ENV_A);
    unsubscribers.push(__subscribeBarkPushConfigForTests(ENV_A, () => {}));
    const reqB = refreshBarkPushConfig(ENV_B);

    expect(reqA1).toBe(reqA2);
    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(2);
    expect(__getBarkPushSnapshotForTests(ENV_A).loading).toBe(true);
    expect(__getBarkPushSnapshotForTests(ENV_B).loading).toBe(true);

    envADeferred.resolve(
      makeConfigResponse({ enabled: true, serverUrl: "https://api.day.app/dedup-a" }),
    );
    envBDeferred.resolve(
      makeConfigResponse({ enabled: false, serverUrl: "https://api.day.app/dedup-b" }),
    );

    const [resA1, resA2, resB] = await Promise.all([reqA1, reqA2, reqB]);
    expect(resA1).toEqual(resA2);
    expect(resA1.ok).toBe(true);
    expect(resB.ok).toBe(true);
    expect(__getBarkPushSnapshotForTests(ENV_A).config.serverUrl).toBe(
      "https://api.day.app/dedup-a",
    );
    expect(__getBarkPushSnapshotForTests(ENV_B).config.serverUrl).toBe(
      "https://api.day.app/dedup-b",
    );
  });

  it("prevents a stale in-flight refresh from overwriting a newer saveBarkPushConfig result", async () => {
    const staleGet = createDeferred<Response>();

    fetchWebCustomApiMock.mockImplementation(
      async (_path: string, options?: { readonly method?: string }) => {
        if (options?.method === "POST") {
          return makeConfigResponse({
            enabled: true,
            serverUrl: "https://api.day.app/fresh-saved",
          });
        }
        return staleGet.promise;
      },
    );

    const pendingRefresh = refreshBarkPushConfig(ENV_A);
    const saveResult = await saveBarkPushConfig(
      { enabled: true, serverUrl: "https://api.day.app/fresh-saved" },
      ENV_A,
    );
    expect(saveResult.ok).toBe(true);

    staleGet.resolve(
      new Response(JSON.stringify({ ok: false, error: "Stale timeout" }), {
        status: 504,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await pendingRefresh;

    expect(__getBarkPushSnapshotForTests(ENV_A)).toMatchObject({
      loading: false,
      loaded: true,
      loadError: null,
      config: {
        enabled: true,
        serverUrl: "https://api.day.app/fresh-saved",
      },
    });
  });
});
