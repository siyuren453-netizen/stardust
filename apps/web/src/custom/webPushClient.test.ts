import { DEFAULT_CLIENT_SETTINGS, EnvironmentId } from "@t3tools/contracts";
import {
  __setClientSettingsForTests,
  __resetClientSettingsPersistenceForTests,
} from "../hooks/useSettings";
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
  __getWebPushSnapshotForTests,
  __resetWebPushClientForTests,
  __subscribeWebPushStateForTests,
  refreshWebPushState,
  subscribeWebPush,
} from "./webPushClient";

const ENV_A = EnvironmentId.make("env-webpush-a");
const ENV_B = EnvironmentId.make("env-webpush-b");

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
  const unsubscribe = __subscribeWebPushStateForTests(environmentId, () => {
    if (!__getWebPushSnapshotForTests(environmentId).loading) {
      resolveSettled();
    }
  });
  if (!__getWebPushSnapshotForTests(environmentId).loading) {
    resolveSettled();
  }
  return { unsubscribe, settled };
}

function stubSupportedWebPushGlobals(options?: {
  readonly endpoint?: string | null;
  readonly permission?: NotificationPermission;
  readonly desktopBridge?: boolean;
}) {
  const endpoint =
    options?.endpoint === undefined ? "https://push.example/sub-1" : options.endpoint;
  const subscription = endpoint ? ({ endpoint } as PushSubscription) : null;

  vi.stubGlobal("window", {
    isSecureContext: true,
    PushManager: {},
    matchMedia: () => ({ matches: false }),
    ...(options?.desktopBridge ? { desktopBridge: {} } : {}),
  });
  vi.stubGlobal("navigator", {
    userAgent: "Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36",
    maxTouchPoints: 0,
    serviceWorker: {
      getRegistration: vi.fn(async () => ({
        pushManager: {
          getSubscription: vi.fn(async () => subscription),
        },
      })),
    },
  });
  vi.stubGlobal("Notification", {
    permission: options?.permission ?? "granted",
  });
}

function makeWebPushConfigResponse(subscriptionCount: number): Response {
  return new Response(
    JSON.stringify({
      ok: true,
      vapidPublicKey:
        "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
      subscriptionCount,
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

describe("webPushClient", () => {
  const unsubscribers: Array<() => void> = [];

  beforeEach(() => {
    __resetWebPushClientForTests();
    fetchWebCustomApiMock.mockReset();
    readPrimaryEnvironmentIdMock.mockReset();
    readPrimaryEnvironmentIdMock.mockReturnValue(ENV_A);
    stubSupportedWebPushGlobals();
  });

  afterEach(() => {
    for (const unsubscribe of unsubscribers.splice(0)) {
      unsubscribe();
    }
    __resetWebPushClientForTests();
    __resetClientSettingsPersistenceForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uploads the current device event selection with a browser subscription", async () => {
    const notificationEvents = { approval: false, input: true, completion: true, failure: false };
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, notificationEvents });
    vi.stubGlobal("localStorage", { getItem: () => "1" });
    const endpoint = "https://push.example/sub-1";
    const subscription = {
      endpoint,
      options: {},
      toJSON: () => ({ endpoint, keys: { p256dh: "test", auth: "test" } }),
    };
    Object.assign(navigator.serviceWorker, {
      register: vi.fn(),
      ready: Promise.resolve({ pushManager: { getSubscription: async () => subscription } }),
    });
    fetchWebCustomApiMock
      .mockResolvedValueOnce(makeWebPushConfigResponse(1))
      .mockResolvedValueOnce(Response.json({ ok: true, subscriptionCount: 1 }));
    expect((await subscribeWebPush()).ok).toBe(true);
    expect(JSON.parse(fetchWebCustomApiMock.mock.calls[1]![1].body)).toMatchObject({
      endpoint,
      notificationEvents,
    });
  });

  it("retries automatically on re-entry after initial load failure and stops refetching after success", async () => {
    fetchWebCustomApiMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, error: "Backend warming up" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(makeWebPushConfigResponse(2));

    const first = subscribeAndWaitSettled(ENV_A);
    await first.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(1);
    expect(__getWebPushSnapshotForTests(ENV_A)).toMatchObject({
      supportState: "supported",
      loading: false,
      subscribed: true,
      endpoint: "https://push.example/sub-1",
      serverSubscriptionCount: null,
      loadError: "Backend warming up",
    });

    first.unsubscribe();

    const second = subscribeAndWaitSettled(ENV_A);
    await second.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(2);
    expect(__getWebPushSnapshotForTests(ENV_A)).toMatchObject({
      loading: false,
      subscribed: true,
      serverSubscriptionCount: 2,
      loadError: null,
    });

    second.unsubscribe();

    const third = subscribeAndWaitSettled(ENV_A);
    unsubscribers.push(third.unsubscribe);
    await third.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(2);
  });

  it("recovers from failure and clears loadError when refreshWebPushState is called manually", async () => {
    fetchWebCustomApiMock
      .mockRejectedValueOnce(new Error("connection reset"))
      .mockResolvedValueOnce(makeWebPushConfigResponse(4));

    const failedSnapshot = await refreshWebPushState(ENV_A);
    expect(failedSnapshot.loadError).not.toBeNull();
    expect(failedSnapshot.serverSubscriptionCount).toBeNull();

    const recoveredSnapshot = await refreshWebPushState({ environmentId: ENV_A });
    expect(recoveredSnapshot).toMatchObject({
      loading: false,
      subscribed: true,
      serverSubscriptionCount: 4,
      loadError: null,
    });
  });

  it("re-fetches when switching environments and keeps loadError and subscription counts isolated", async () => {
    fetchWebCustomApiMock.mockImplementation(
      async (_path: string, options?: { readonly environmentId?: EnvironmentId | null }) => {
        if (options?.environmentId === ENV_A) {
          return makeWebPushConfigResponse(3);
        }
        return new Response(
          JSON.stringify({ ok: false, message: "Remote push config unavailable" }),
          {
            status: 502,
            headers: { "Content-Type": "application/json" },
          },
        );
      },
    );

    const envASub = subscribeAndWaitSettled(undefined);
    unsubscribers.push(envASub.unsubscribe);
    await envASub.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(1);
    expect(__getWebPushSnapshotForTests(ENV_A)).toMatchObject({
      serverSubscriptionCount: 3,
      loadError: null,
    });

    readPrimaryEnvironmentIdMock.mockReturnValue(ENV_B);
    const envBSub = subscribeAndWaitSettled(undefined);
    unsubscribers.push(envBSub.unsubscribe);
    await envBSub.settled;

    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(2);
    expect(__getWebPushSnapshotForTests(ENV_B)).toMatchObject({
      serverSubscriptionCount: null,
      loadError: "Remote push config unavailable",
    });
    expect(__getWebPushSnapshotForTests(ENV_A)).toMatchObject({
      serverSubscriptionCount: 3,
      loadError: null,
    });
  });

  it("deduplicates concurrent in-flight requests per environment while allowing parallel environments", async () => {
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

    const reqA1 = refreshWebPushState(ENV_A);
    const reqA2 = refreshWebPushState({ environmentId: ENV_A });
    unsubscribers.push(__subscribeWebPushStateForTests(ENV_A, () => {}));
    const reqB = refreshWebPushState(ENV_B);

    expect(reqA1).toBe(reqA2);
    expect(__getWebPushSnapshotForTests(ENV_A).loading).toBe(true);
    expect(__getWebPushSnapshotForTests(ENV_B).loading).toBe(true);
    await Promise.resolve();
    expect(fetchWebCustomApiMock).toHaveBeenCalledTimes(2);

    envADeferred.resolve(makeWebPushConfigResponse(1));
    envBDeferred.resolve(makeWebPushConfigResponse(5));

    const [snapA1, snapA2, snapB] = await Promise.all([reqA1, reqA2, reqB]);
    expect(snapA1).toBe(snapA2);
    expect(snapA1).toMatchObject({ serverSubscriptionCount: 1, loadError: null, loading: false });
    expect(snapB).toMatchObject({ serverSubscriptionCount: 5, loadError: null, loading: false });
  });

  it("skips server requests and clears loadError when running in Electron", async () => {
    stubSupportedWebPushGlobals({ desktopBridge: true });

    const snapshot = await refreshWebPushState(ENV_A);
    expect(fetchWebCustomApiMock).not.toHaveBeenCalled();
    expect(snapshot).toMatchObject({
      supportState: "electron",
      loading: false,
      subscribed: false,
      serverSubscriptionCount: null,
      loadError: null,
    });
  });
});
