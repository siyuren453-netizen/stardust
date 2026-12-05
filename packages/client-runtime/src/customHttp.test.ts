import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as TestClock from "effect/testing/TestClock";
import * as Effect from "effect/Effect";
import { EnvironmentId } from "@t3tools/contracts";
import { createCustomHttpClient, CustomHttpError } from "@t3tools/client-runtime/custom-http";
import { RemoteEnvironmentAuthorization } from "./authorization/service.ts";
import { RelayConnectionTarget, type PreparedHttpAuthorization } from "./connection/model.ts";
import { ManagedRelayDpopSigner, type ManagedRelayDpopProofInput } from "./relay/managedRelay.ts";

const environmentId = EnvironmentId.make("test-environment");
const target = new RelayConnectionTarget({ environmentId, label: "Test" });
const base = { target, environmentId, httpBaseUrl: "https://host.test/prefix" };
const path = "/api/custom/file-transfer";
const auth = (accessToken: string) => ({
  _tag: "Dpop" as const,
  accessToken,
  expiresAtEpochMs: 10_000,
});

function client(httpAuthorization: PreparedHttpAuthorization | null, send: typeof fetch) {
  return createCustomHttpClient({ ...base, httpAuthorization }, send);
}

function relay(send: typeof fetch, refresh?: () => Effect.Effect<never>) {
  const createProof = vi.fn(({ accessToken }: ManagedRelayDpopProofInput) =>
    Effect.succeed("proof-" + accessToken),
  );
  const unexpected = () => Effect.die("Unexpected socket operation");
  const authorizeDpopHttp: RemoteEnvironmentAuthorization["Service"]["authorizeDpopHttp"] = ({
    rejectedAccessToken,
  }) => {
    if (rejectedAccessToken && refresh) return refresh();
    return Effect.succeed({
      environmentId,
      label: "Test",
      httpBaseUrl: rejectedAccessToken ? "https://renewed.test" : base.httpBaseUrl,
      httpAuthorization: auth(rejectedAccessToken ? "renewed" : "current"),
    });
  };
  const instance = createCustomHttpClient(
    { ...base, httpAuthorization: auth("initial") },
    send,
  ).pipe(
    Effect.provideService(RemoteEnvironmentAuthorization, {
      authorizeDpopHttp,
      authorizeDirectDpopHttp: unexpected,
      authorizeBearer: unexpected,
      authorizeDpop: unexpected,
      authorizeDirectDpop: unexpected,
      rememberCheckedDescriptor: unexpected,
      renewDpopBeforeExpiry: unexpected,
    }),
    Effect.provideService(ManagedRelayDpopSigner, {
      createProof,
      thumbprint: Effect.succeed("test"),
    }),
  );
  return { instance, createProof };
}

it.effect("uses the environment bearer and cookie modes, including path prefixes", () =>
  Effect.gen(function* () {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(new Response());
    const cookie = yield* client(null, send);
    const bearer = yield* client({ _tag: "Bearer", token: "session" }, send);
    yield* Effect.promise(async () => {
      expect(
        await bearer.request(path, {
          method: "POST",
          headers: { Authorization: "obsolete", "X-App": "test" },
          body: "hello",
          parseJson: true,
        }),
      ).toEqual({ ok: true });
      const [url, options] = send.mock.calls[0]!;
      expect(url).toBe(base.httpBaseUrl + path);
      expect(options).toMatchObject({ method: "POST", body: "hello", credentials: "omit" });
      expect(new Headers(options?.headers).get("authorization")).toBe("Bearer session");
      expect(new Headers(options?.headers).get("x-app")).toBe("test");
      await cookie.request(path);
      expect(send.mock.calls[1]?.[1]?.credentials).toBe("include");
      await expect(bearer.request("https://other.test")).rejects.toBeInstanceOf(CustomHttpError);
      expect(send).toHaveBeenCalledTimes(2);
    });
  }),
);

it.effect("refreshes a rejected relay token once and signs the new route and method", () =>
  Effect.gen(function* () {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response());
    const { instance, createProof } = relay(send);
    const api = yield* instance;
    yield* Effect.promise(async () => {
      await api.request(path, { method: "PUT", body: "hello" });
      expect(createProof.mock.calls.map(([input]) => input)).toEqual([
        { accessToken: "current", method: "PUT", url: base.httpBaseUrl + path },
        { accessToken: "renewed", method: "PUT", url: "https://renewed.test" + path },
      ]);
      const headers = new Headers(send.mock.calls[1]?.[1]?.headers);
      expect(headers.get("authorization")).toBe("DPoP renewed");
      expect(headers.get("dpop")).toBe("proof-renewed");
    });
  }),
);

it.effect.each(["x-t3-trace-id", "x-trace-id", undefined])(
  "preserves HTTP diagnostics and caps retries (%s)",
  (header) =>
    Effect.gen(function* () {
      const send = vi.fn<typeof fetch>().mockImplementation(async () =>
        Response.json(
          {
            errorCode: "auth_invalid",
            traceId: "body",
            dpopFailureReason: "invalid_proof",
            message: "Rejected",
          },
          { status: 401, ...(header ? { headers: { [header]: "header" } } : {}) },
        ),
      );
      const { instance } = relay(send);
      const api = yield* instance;
      yield* Effect.promise(async () => {
        await expect(api.request(path)).rejects.toMatchObject({
          message: "Rejected",
          status: 401,
          code: "auth_invalid",
          traceId: header ? "header" : "body",
          dpopFailureReason: "invalid_proof",
          aborted: false,
          timedOut: false,
        });
        expect(send).toHaveBeenCalledTimes(2);
      });
    }),
);

it.effect("aborts a pending refresh without replaying the original operation", () =>
  Effect.gen(function* () {
    const started = Promise.withResolvers<void>();
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    const { instance } = relay(send, () => {
      started.resolve();
      return Effect.never;
    });
    const api = yield* instance;
    yield* Effect.promise(async () => {
      const controller = new AbortController();
      const pending = api.request(path, { signal: controller.signal, timeoutMs: 0 });
      await started.promise;
      controller.abort();
      await expect(pending).rejects.toMatchObject({ aborted: true, timedOut: false });
      expect(send).toHaveBeenCalledTimes(1);
    });
  }),
);

it.effect("aborts the transport at the default 15 second deadline", () =>
  Effect.gen(function* () {
    const started = Promise.withResolvers<AbortSignal>();
    const api = yield* client(null, async (_, init) => {
      started.resolve(init!.signal!);
      return new Promise<Response>(() => {});
    });
    const failed = expect(api.request(path)).rejects.toMatchObject({
      aborted: true,
      timedOut: true,
    });
    const signal = yield* Effect.promise(() => started.promise);
    yield* TestClock.adjust(14_999);
    expect(signal.aborted).toBe(false);
    yield* TestClock.adjust(1);
    yield* Effect.promise(() => failed);
    expect(signal.aborted).toBe(true);
  }),
);

it.effect("prepares a multiplex stream and renews a rejected handshake", () =>
  Effect.gen(function* () {
    const { instance } = relay(vi.fn<typeof fetch>());
    const api = yield* instance;
    yield* Effect.promise(async () => {
      const topics = ["group-rooms", "file-transfer", "group-rooms"] as const;
      const prepared = await api.prepareEvents(topics);
      expect(new URL(prepared.url).searchParams.get("topics")).toBe("group-rooms,file-transfer");
      expect(prepared.headers.get("accept")).toBe("text/event-stream");
      const controller = new AbortController();
      const attempts: string[] = [];
      await api.runEventStream(topics, controller.signal, async (request, _, onMessage) => {
        attempts.push(request.headers.get("authorization")!);
        if (attempts.length === 1) throw new CustomHttpError({ message: "Expired", status: 401 });
        onMessage();
        controller.abort();
      });
      expect(attempts).toEqual(["DPoP current", "DPoP renewed"]);
    });
  }),
);

it.effect(
  "supports prepareRequest, raw error responses, retryOnUnauthorized=false, and injected request preparation",
  () =>
    Effect.gen(function* () {
      const send = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ conflict: true, rev: 7 }, { status: 409 }))
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(Response.json({ renewed: true }, { status: 200 }));
      const prepareImpl = vi.fn<NonNullable<Parameters<typeof createCustomHttpClient>[2]>>(
        ({ method, url, rejectedAccessToken }) =>
          Effect.succeed({
            url: url(
              rejectedAccessToken ? "https://injected-renewed.test" : "https://injected.test",
            ),
            headers: {
              authorization: rejectedAccessToken ? "DPoP renewed" : "DPoP current",
              "x-prepared-method": method,
            },
            authorization: {
              _tag: "Dpop" as const,
              accessToken: rejectedAccessToken ? "renewed" : "current",
              expiresAtEpochMs: 10_000,
            },
          }),
      );
      const api = yield* createCustomHttpClient(
        { ...base, httpAuthorization: auth("initial") },
        send,
        prepareImpl,
      );
      yield* Effect.promise(async () => {
        const prepared = await api.prepareRequest(path, "POST", { "X-Custom": "yes" });
        expect(prepared.url).toBe("https://injected.test" + path);
        expect(prepared.headers.get("authorization")).toBe("DPoP current");
        expect(prepared.headers.get("x-prepared-method")).toBe("POST");
        expect(prepared.headers.get("x-custom")).toBe("yes");
        expect(prepared.credentials).toBe("omit");

        const conflict = await api.request(path, {
          method: "PUT",
          returnErrorResponse: true,
        });
        expect(conflict.status).toBe(409);
        expect(await conflict.json()).toEqual({ conflict: true, rev: 7 });

        const noRetry = await api.request(path, {
          retryOnUnauthorized: false,
          returnErrorResponse: true,
        });
        expect(noRetry.status).toBe(401);
        expect(send).toHaveBeenCalledTimes(2);

        const retried = await api.request(path, {
          returnErrorResponse: true,
          parseJson: true,
        });
        expect(retried).toEqual({ renewed: true });
        expect(send).toHaveBeenCalledTimes(4);
      });
    }),
);
