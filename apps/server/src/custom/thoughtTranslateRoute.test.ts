import { expect, it } from "@effect/vitest";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  SecretProviderId,
  type ServerSettings,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http";
import { describe, vi } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";
import {
  PersonalSyncService,
  type PersonalSyncThoughtTranslatorCredentials,
} from "./personalSyncService.ts";
import {
  makeThoughtTranslateRoutes,
  normalizeLlmEndpointUrl,
  splitTextForTranslate,
  validateUpstreamTargetUrl,
  type DnsLookupFn,
  type ThoughtTranslateRouteOptions,
} from "./thoughtTranslateRoute.ts";

function buildServicesLayer(credential: "operate" | "read" | "none") {
  return Layer.mergeAll(
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({
      authenticateHttpRequest: () =>
        credential === "none"
          ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
          : Effect.succeed({
              sessionId: AuthSessionId.make("translate-test"),
              subject: "test",
              method: "browser-session-cookie",
              scopes:
                credential === "operate"
                  ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                  : [AuthOrchestrationReadScope],
            } as EnvironmentAuth.AuthenticatedSession),
    }),
    NodeServices.layer,
    NodeHttpPlatform.layer,
  );
}

function buildHandler(
  credential: "operate" | "read" | "none",
  options: ThoughtTranslateRouteOptions = {},
) {
  const services = buildServicesLayer(credential);

  return HttpRouter.toWebHandler(
    makeThoughtTranslateRoutes(options).pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
}

function buildServerClient(
  credential: "operate" | "read" | "none",
  options: ThoughtTranslateRouteOptions = {},
  hooks: {
    readonly onEnterGate?: (() => void) | undefined;
    readonly onServerInterrupt?: (() => void) | undefined;
  } = {},
) {
  const services = buildServicesLayer(credential);
  return Effect.gen(function* () {
    const baseClock = yield* Clock.Clock;
    const trackedClock: Clock.Clock = {
      ...baseClock,
      currentTimeMillis: baseClock.currentTimeMillis.pipe(
        Effect.tap(() => Effect.sync(() => hooks.onEnterGate?.())),
      ),
    };
    const requestServices = Layer.mergeAll(services, Layer.succeed(Clock.Clock, trackedClock));
    const built = yield* Layer.build(
      HttpRouter.serve(
        makeThoughtTranslateRoutes(options).pipe(HttpRouter.provideRequest(requestServices)),
        {
          disableListenLog: true,
          disableLogger: true,
          middleware: (effect) =>
            effect.pipe(Effect.onInterrupt(() => Effect.sync(() => hooks.onServerInterrupt?.()))),
        },
      ).pipe(Layer.provideMerge(NodeHttpServer.layerTest)),
    );
    const client = Context.get(built, HttpClient.HttpClient);
    return (path: string, body: unknown) =>
      client.execute(HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body)));
  });
}

function postJson(path: string, body: unknown): Request {
  return new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("thoughtTranslateRoute authentication & SSRF protection", () => {
  it("enforces EnvironmentAuth authentication and operate scope", async () => {
    const unauth = buildHandler("none");
    const readOnly = buildHandler("read");
    try {
      const r1 = await unauth.handler(
        postJson("/api/custom/translate", { mode: "machine", text: "Hello" }),
      );
      expect(r1.status).toBe(401);

      const r2 = await readOnly.handler(
        postJson("/api/custom/translate/diagnose", { mode: "machine" }),
      );
      expect(r2.status).toBe(403);
    } finally {
      await unauth.dispose();
      await readOnly.dispose();
    }
  });

  it.each([
    "http://169.254.169.254/latest/meta-data",
    "http://169.254.170.2/v2/credentials",
    "http://100.100.100.200/latest/meta-data",
    "http://metadata.google.internal/computeMetadata/v1",
    "http://10.0.0.1:8080/v1",
    "http://172.16.4.2/v1",
    "http://192.168.1.50/v1",
    "http://0.0.0.0:11434/v1",
    "http://[::ffff:169.254.169.254]/v1",
    "http://[fe80::1]/v1",
    "http://[fd00:ec2::254]/latest/meta-data",
    "file:///etc/passwd",
    "https://user:secret@api.openai.com/v1",
  ])("blocks SSRF target %s", async (blockedBaseUrl) => {
    const fetchSpy = vi.fn<typeof fetch>();
    const { handler, dispose } = buildHandler("operate", { fetchImpl: fetchSpy });
    try {
      const response = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Checking route",
          baseUrl: blockedBaseUrl,
          model: "gpt-4o-mini",
          apiKey: "sk-live-secret",
        }),
      );
      expect(response.status).toBe(400);
      const json = (await response.json()) as { ok: boolean; errorCode: string };
      expect(json.ok).toBe(false);
      expect(json.errorCode).toBe("ssrf_blocked");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      await dispose();
    }
  });

  it.each(["169.254.169.254", "198.51.100.1"])(
    "rejects a DNS result containing %s",
    async (address) => {
      const dnsLookup = vi.fn<DnsLookupFn>(async () => [
        { address: "93.184.216.34", family: 4 },
        { address, family: 4 },
      ]);
      await expect(
        validateUpstreamTargetUrl("https://api.example./v1", dnsLookup),
      ).resolves.toMatchObject({
        ok: false,
        errorCode: "ssrf_blocked",
        message: "Blocked endpoint resolving to private or metadata IP (api.example).",
      });
      expect(dnsLookup).toHaveBeenCalledWith("api.example.");
    },
  );

  it("allows TUN proxy Fake-IP (198.18.0.0/15) DNS targets for LLM translation while blocking mixed private or metadata IPs", async () => {
    const fakeIpDns: DnsLookupFn = async () => [{ address: "198.18.0.42", family: 4 }];
    await expect(
      validateUpstreamTargetUrl("https://api.openai.com/v1", fakeIpDns),
    ).resolves.toMatchObject({
      ok: true,
      isLoopback: false,
    });

    await expect(
      validateUpstreamTargetUrl("https://api.openai.com/v1", fakeIpDns, {
        allowProxyFakeIp: false,
      }),
    ).resolves.toMatchObject({
      ok: false,
      errorCode: "ssrf_blocked",
    });

    await expect(
      validateUpstreamTargetUrl("https://api.openai.com/v1", async () => [
        { address: "198.18.0.42", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ]),
    ).resolves.toMatchObject({
      ok: false,
      errorCode: "ssrf_blocked",
    });

    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "通过 TUN 代理翻译成功。" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const { handler, dispose } = buildHandler("operate", {
      fetchImpl: fetchSpy,
      dnsLookup: async () => [{ address: "198.19.4.5", family: 4 }],
    });
    try {
      const response = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Translate via TUN proxy",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          apiKey: "sk-test",
        }),
      );
      expect(response.status).toBe(200);
      const json = (await response.json()) as { ok: boolean; translatedText: string };
      expect(json).toMatchObject({ ok: true, translatedText: "通过 TUN 代理翻译成功。" });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      await dispose();
    }
  });

  it("allows local localhost and 127.0.0.1 Ollama endpoints without an API key", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBeNull();
      expect(init?.redirect).toBe("manual");
      expect(String(input)).toBe("http://127.0.0.1:11434/v1/chat/completions");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "正在检查路由文件 src/app.ts:12。" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const { handler, dispose } = buildHandler("operate", { fetchImpl: fetchSpy });
    try {
      const response = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Checking route file src/app.ts:12.",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect(response.status).toBe(200);
      const json = (await response.json()) as { ok: boolean; translatedText: string };
      expect(json.ok).toBe(true);
      expect(json.translatedText).toBe("正在检查路由文件 src/app.ts:12。");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      await dispose();
    }
  });

  it("disables automatic redirects to prevent cross-origin API key leakage", async () => {
    const publicDns: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "https://evil.example/steal" },
      }),
    );

    const { handler, dispose } = buildHandler("operate", {
      fetchImpl: fetchSpy,
      dnsLookup: publicDns,
    });
    try {
      const response = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Translate this thought",
          baseUrl: "https://api.example.com/v1",
          model: "gpt-4o-mini",
          apiKey: "sk-super-secret",
        }),
      );
      expect(response.status).toBe(502);
      const json = (await response.json()) as {
        ok: boolean;
        errorCode: string;
        statusCode: number;
      };
      expect(json.ok).toBe(false);
      expect(json.errorCode).toBe("redirect_blocked");
      expect(json.statusCode).toBe(302);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      await dispose();
    }
  });

  it("normalizes OpenAI-compatible and native Ollama endpoint URLs", () => {
    expect(normalizeLlmEndpointUrl("http://localhost:11434")).toEqual({
      endpointUrl: "http://localhost:11434/v1/chat/completions",
      isOllamaNativeChat: false,
    });
    expect(normalizeLlmEndpointUrl("http://localhost:11434/v1/")).toEqual({
      endpointUrl: "http://localhost:11434/v1/chat/completions",
      isOllamaNativeChat: false,
    });
    expect(normalizeLlmEndpointUrl("http://localhost:11434/api/chat")).toEqual({
      endpointUrl: "http://localhost:11434/api/chat",
      isOllamaNativeChat: true,
    });
  });
});

describe("thoughtTranslateRoute concurrency, timeout, and diagnostics", () => {
  it("caps concurrent upstream requests at 3 and rejects overflow beyond queue capacity", async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    let startedCount = 0;
    const resolvers: Array<() => void> = [];
    const startWaiters: Array<() => void> = [];

    const waitForStarted = (targetCount: number) =>
      startedCount >= targetCount
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            const check = () => {
              if (startedCount >= targetCount) {
                resolve();
              } else {
                startWaiters.push(check);
              }
            };
            startWaiters.push(check);
          });

    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async () => {
      inFlight += 1;
      startedCount += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      const pendingWaiters = startWaiters.splice(0, startWaiters.length);
      for (const wake of pendingWaiters) {
        wake();
      }
      await new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
      inFlight -= 1;
      return new Response(JSON.stringify([[["已翻译文本", "source"]]]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const { handler, dispose } = buildHandler("operate", {
      fetchImpl: fetchSpy,
      maxConcurrency: 3,
      maxQueue: 2,
    });

    try {
      // 3 active + 2 queued = 5 accepted, 6th must immediately fail with 429.
      const pending = Array.from({ length: 6 }, (_, index) =>
        handler(
          postJson("/api/custom/translate", {
            mode: "machine",
            text: `Reasoning chunk ${index}`,
          }),
        ),
      );

      await waitForStarted(3);
      expect(peakInFlight).toBe(3);
      expect(inFlight).toBe(3);

      // Release slots deterministically as each queued request enters execution.
      resolvers.shift()?.();
      await waitForStarted(4);
      expect(peakInFlight).toBe(3);

      resolvers.shift()?.();
      await waitForStarted(5);
      expect(peakInFlight).toBe(3);

      for (const release of resolvers.splice(0, resolvers.length)) {
        release();
      }

      const responses = await Promise.all(pending);
      const statuses = responses.map((res) => res.status).sort((a, b) => a - b);
      expect(peakInFlight).toBe(3);
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    } finally {
      await dispose();
    }
  });

  it("aborts slow upstreams when timeoutMs expires", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    const { handler, dispose } = buildHandler("operate", {
      fetchImpl: fetchSpy,
      timeoutMs: 100,
    });
    try {
      const response = await handler(
        postJson("/api/custom/translate", {
          mode: "machine",
          text: "Slow upstream",
        }),
      );
      expect(response.status).toBe(504);
      const json = (await response.json()) as { ok: boolean; errorCode: string };
      expect(json.ok).toBe(false);
      expect(json.errorCode).toBe("timeout");
    } finally {
      await dispose();
    }
  });

  it("returns structured diagnostic results for machine and local Ollama endpoints", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("translate.googleapis.com")) {
        return new Response(JSON.stringify([[["检查 src/app.ts:12 后再修复。", "source"]]]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          message: { content: "先检查 src/app.ts:12，再应用修复。" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const { handler, dispose } = buildHandler("operate", { fetchImpl: fetchSpy });
    try {
      const machineRes = await handler(
        postJson("/api/custom/translate/diagnose", { mode: "machine", targetLang: "zh-CN" }),
      );
      expect(machineRes.status).toBe(200);
      const machineJson = (await machineRes.json()) as {
        ok: boolean;
        mode: string;
        latencyMs: number;
        statusCode: number;
        target: string;
        sample: string;
        message: string;
      };
      expect(machineJson.ok).toBe(true);
      expect(machineJson.mode).toBe("machine");
      expect(machineJson.statusCode).toBe(200);
      expect(machineJson.latencyMs).toBeGreaterThanOrEqual(0);
      expect(machineJson.sample).toContain("src/app.ts:12");

      const ollamaRes = await handler(
        postJson("/api/custom/translate/diagnose", {
          mode: "llm",
          baseUrl: "http://localhost:11434/api/chat",
          model: "qwen2.5:7b",
        }),
      );
      expect(ollamaRes.status).toBe(200);
      const ollamaJson = (await ollamaRes.json()) as {
        ok: boolean;
        mode: string;
        target: string;
        sample: string;
      };
      expect(ollamaJson.ok).toBe(true);
      expect(ollamaJson.mode).toBe("llm");
      expect(ollamaJson.target).toBe("http://localhost:11434/api/chat");
      expect(ollamaJson.sample).toContain("src/app.ts:12");
    } finally {
      await dispose();
    }
  });

  it.live(
    "aborts upstream fetch signal immediately when the request Effect Fiber is interrupted",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let capturedSignal: AbortSignal | undefined;
          let callCount = 0;
          const fetchStarted = yield* Deferred.make<void>();
          const upstreamAborted = yield* Deferred.make<void>();
          const serverInterrupted = yield* Deferred.make<void>();

          const fetchSpy = vi.fn<typeof fetch>().mockImplementation((_input, init) => {
            callCount += 1;
            if (callCount === 1) {
              capturedSignal = init?.signal ?? undefined;
              Deferred.doneUnsafe(fetchStarted, Effect.void);
              return new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener(
                  "abort",
                  () => {
                    Deferred.doneUnsafe(upstreamAborted, Effect.void);
                    reject(new DOMException("Aborted", "AbortError"));
                  },
                  { once: true },
                );
              });
            }
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  choices: [{ message: { content: "后续请求正常完成" } }],
                }),
                { status: 200, headers: { "content-type": "application/json" } },
              ),
            );
          });

          const post = yield* buildServerClient(
            "operate",
            {
              fetchImpl: fetchSpy,
              maxConcurrency: 1,
              timeoutMs: 30_000,
            },
            {
              onServerInterrupt: () => {
                Deferred.doneUnsafe(serverInterrupted, Effect.void);
              },
            },
          );

          const cancelledFiber = yield* post("/api/custom/translate", {
            mode: "llm",
            text: "Cancel me while waiting on upstream",
            baseUrl: "http://127.0.0.1:11434",
            model: "qwen2.5:7b",
          }).pipe(Effect.forkChild);

          yield* Deferred.await(fetchStarted);
          expect(capturedSignal).toBeDefined();
          expect(capturedSignal?.aborted).toBe(false);

          yield* Fiber.interrupt(cancelledFiber);
          yield* Deferred.await(upstreamAborted);
          expect(capturedSignal?.aborted).toBe(true);
          yield* Deferred.await(serverInterrupted);

          // Concurrency slot must be released so the next request succeeds immediately.
          const nextResponse = yield* post("/api/custom/translate", {
            mode: "llm",
            text: "Follow-up request",
            baseUrl: "http://127.0.0.1:11434",
            model: "qwen2.5:7b",
          });
          expect(nextResponse.status).toBe(200);
          expect(fetchSpy).toHaveBeenCalledTimes(2);
        }),
      ),
  );

  it.live(
    "releases queued concurrency slots immediately on Fiber interruption without invoking upstream fetch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let releaseFirst!: () => void;
          let waitingForQueued = false;
          let waitingForReplacement = false;
          const requestedUrls: string[] = [];
          const firstStarted = yield* Deferred.make<void>();
          const queuedEntered = yield* Deferred.make<void>();
          const queuedInterrupted = yield* Deferred.make<void>();
          const replacementEntered = yield* Deferred.make<void>();

          const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (input) => {
            const url = String(input);
            requestedUrls.push(url);
            if (requestedUrls.length === 1) {
              Deferred.doneUnsafe(firstStarted, Effect.void);
              await new Promise<void>((resolve) => {
                releaseFirst = resolve;
              });
            }
            return new Response(JSON.stringify([[["已翻译", "source"]]]), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          });

          const post = yield* buildServerClient(
            "operate",
            {
              fetchImpl: fetchSpy,
              maxConcurrency: 1,
              maxQueue: 1,
              timeoutMs: 30_000,
            },
            {
              onEnterGate: () => {
                if (waitingForQueued) {
                  waitingForQueued = false;
                  Deferred.doneUnsafe(queuedEntered, Effect.void);
                } else if (waitingForReplacement) {
                  waitingForReplacement = false;
                  Deferred.doneUnsafe(replacementEntered, Effect.void);
                }
              },
              onServerInterrupt: () => {
                Deferred.doneUnsafe(queuedInterrupted, Effect.void);
              },
            },
          );

          const firstFiber = yield* post("/api/custom/translate", {
            mode: "machine",
            text: "First active",
          }).pipe(Effect.forkChild);
          yield* Deferred.await(firstStarted);

          waitingForQueued = true;
          const queuedFiber = yield* post("/api/custom/translate", {
            mode: "machine",
            text: "Queued then cancelled",
          }).pipe(Effect.forkChild);
          yield* Deferred.await(queuedEntered);
          yield* Effect.yieldNow;

          // Queue (capacity 1) is now full, so an extra request is rejected with 429.
          const overflow = yield* post("/api/custom/translate", {
            mode: "machine",
            text: "Overflow probe",
          });
          expect(overflow.status).toBe(429);

          // Interrupting the queued request frees its queue slot immediately.
          yield* Fiber.interrupt(queuedFiber);
          yield* Deferred.await(queuedInterrupted);

          waitingForReplacement = true;
          const replacementFiber = yield* post("/api/custom/translate", {
            mode: "machine",
            text: "Replacement queued",
          }).pipe(Effect.forkChild);
          yield* Deferred.await(replacementEntered);

          releaseFirst();

          const firstRes = yield* Fiber.join(firstFiber);
          const replacementRes = yield* Fiber.join(replacementFiber);
          expect(firstRes.status).toBe(200);
          expect(replacementRes.status).toBe(200);
          expect(fetchSpy).toHaveBeenCalledTimes(2);
          expect(requestedUrls.some((url) => url.includes("Queued+then+cancelled"))).toBe(false);
          expect(requestedUrls.some((url) => url.includes("Replacement+queued"))).toBe(true);
        }),
      ),
  );
});

describe("thoughtTranslateRoute PersonalSync encrypted API key fallback", () => {
  function buildHandlerWithPersonalSync(
    credentials: PersonalSyncThoughtTranslatorCredentials | null,
    options: ThoughtTranslateRouteOptions = {},
  ) {
    const baseServices = buildServicesLayer("operate");
    const services =
      credentials === null
        ? baseServices
        : Layer.mergeAll(
            baseServices,
            Layer.mock(PersonalSyncService)({
              getThoughtTranslatorCredentials: Effect.succeed(credentials),
              subscribe: () => () => {},
            }),
          );
    return HttpRouter.toWebHandler(
      makeThoughtTranslateRoutes(options).pipe(HttpRouter.provideRequest(services)),
      { disableLogger: true },
    );
  }

  it("falls back to stored encrypted apiKey, baseUrl, and model on /translate when omitted or redacted", async () => {
    const seenAuthHeaders: Array<string | null> = [];
    const seenUrls: string[] = [];
    const seenModels: string[] = [];
    const publicDns: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get("Authorization"));
      seenUrls.push(String(input));
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      seenModels.push(parsedBody.model ?? "");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "使用服务端托管密钥翻译成功。" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const { handler, dispose } = buildHandlerWithPersonalSync(
      {
        baseUrl: "https://api.example.com/v1",
        model: "gpt-4o-mini",
        apiKey: "sk-stored-encrypted-secret",
        hasApiKey: true,
      },
      { fetchImpl: fetchSpy, dnsLookup: publicDns },
    );
    try {
      // 1. Omitted apiKey, baseUrl, and model all fall back to stored PersonalSync config.
      const resOmitted = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Inspect route handler",
        }),
      );
      expect(resOmitted.status).toBe(200);

      // 2. Redacted placeholder "••••••" triggers fallback to stored key instead of forwarding dots.
      const resRedacted = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Inspect route handler again",
          baseUrl: "https://api.example.com/v1",
          model: "gpt-4.1-mini",
          apiKey: SECRET_REDACTED,
        }),
      );
      expect(resRedacted.status).toBe(200);

      // 3. Explicit new apiKey overrides the stored key.
      const resExplicit = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Test unsaved key",
          baseUrl: "https://api.example.com/v1",
          model: "gpt-4.1-mini",
          apiKey: "sk-explicit-new-key",
        }),
      );
      expect(resExplicit.status).toBe(200);

      expect(seenAuthHeaders).toEqual([
        "Bearer sk-stored-encrypted-secret",
        "Bearer sk-stored-encrypted-secret",
        "Bearer sk-explicit-new-key",
      ]);
      expect(seenUrls).toEqual([
        "https://api.example.com/v1/chat/completions",
        "https://api.example.com/v1/chat/completions",
        "https://api.example.com/v1/chat/completions",
      ]);
      expect(seenModels).toEqual(["gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1-mini"]);
    } finally {
      await dispose();
    }
  });

  it("falls back to stored encrypted apiKey, baseUrl, and model on /translate/diagnose and never forwards redacted placeholders", async () => {
    const seenAuthHeaders: Array<string | null> = [];
    const publicDns: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get("Authorization"));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "诊断连通性正常。" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const withStored = buildHandlerWithPersonalSync(
      {
        baseUrl: "https://api.example.com/v1",
        model: "gpt-4o-mini",
        apiKey: "sk-diagnose-stored-key",
        hasApiKey: true,
      },
      { fetchImpl: fetchSpy, dnsLookup: publicDns },
    );
    try {
      const res1 = await withStored.handler(
        postJson("/api/custom/translate/diagnose", { mode: "llm" }),
      );
      expect(res1.status).toBe(200);

      const res2 = await withStored.handler(
        postJson("/api/custom/translate/diagnose", {
          mode: "llm",
          apiKey: SECRET_REDACTED,
        }),
      );
      expect(res2.status).toBe(200);
    } finally {
      await withStored.dispose();
    }

    const withoutStored = buildHandlerWithPersonalSync(null, {
      fetchImpl: fetchSpy,
      dnsLookup: publicDns,
    });
    try {
      const resNoStored = await withoutStored.handler(
        postJson("/api/custom/translate/diagnose", {
          mode: "llm",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
          apiKey: SECRET_REDACTED,
        }),
      );
      expect(resNoStored.status).toBe(200);
    } finally {
      await withoutStored.dispose();
    }

    expect(seenAuthHeaders).toEqual([
      "Bearer sk-diagnose-stored-key",
      "Bearer sk-diagnose-stored-key",
      null,
    ]);
  });
});

describe("thoughtTranslateRoute chunking, in-flight dedup, LRU cache, and custom relay channels", () => {
  function buildHandlerWithRelayServices(input: {
    readonly credential?: "operate" | "read" | "none";
    readonly personalSync?: PersonalSyncThoughtTranslatorCredentials | null;
    readonly settings?: ServerSettings;
    readonly secrets?: Readonly<Record<string, string | undefined>>;
    readonly options?: ThoughtTranslateRouteOptions;
  }) {
    const baseServices = buildServicesLayer(input.credential ?? "operate");
    const personalSyncLayer =
      input.personalSync !== undefined && input.personalSync !== null
        ? Layer.mock(PersonalSyncService)({
            getThoughtTranslatorCredentials: Effect.succeed(input.personalSync),
            subscribe: () => () => {},
          })
        : Layer.empty;
    const settingsLayer =
      input.settings !== undefined
        ? Layer.succeed(ServerSettingsService.ServerSettingsService, {
            getSettings: Effect.succeed(input.settings),
          } as unknown as ServerSettingsService.ServerSettingsService["Service"])
        : Layer.empty;
    const secretTable = input.secrets;
    const secretsLayer =
      secretTable !== undefined
        ? Layer.succeed(SecretResolver.SecretResolver, {
            read: (
              refs: ReadonlyArray<{ readonly provider: string; readonly reference: string }>,
            ) => Effect.succeed(refs.map((ref) => secretTable[ref.reference])),
            label: (provider: string) => Effect.succeed(provider),
          } as unknown as SecretResolver.SecretResolver["Service"])
        : Layer.empty;
    const services = Layer.mergeAll(baseServices, personalSyncLayer, settingsLayer, secretsLayer);
    return HttpRouter.toWebHandler(
      makeThoughtTranslateRoutes(input.options).pipe(HttpRouter.provideRequest(services)),
      { disableLogger: true },
    );
  }

  it.each([
    ["https://relay.example.com/v1", "https://other.example.com/v1", 400],
    ["", "https://other.example.com/v1", 400],
    ["https://relay.example.com/v1", "https://relay.example.com/v1/chat/completions", 200],
  ])(
    "binds the saved translator key to its stored endpoint (%s to %s)",
    async (baseUrl, requested, status) => {
      const fetchImpl = vi.fn(async () =>
        Response.json({ choices: [{ message: { content: "译文" } }] }),
      );
      const publicDns: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];
      const { handler, dispose } = buildHandlerWithRelayServices({
        personalSync: { baseUrl, apiKey: "stored-key", model: "relay-model", hasApiKey: true },
        options: { fetchImpl, dnsLookup: publicDns },
      });
      try {
        for (const path of ["/api/custom/translate", "/api/custom/translate/diagnose"]) {
          const response = await handler(
            postJson(path, {
              mode: "llm",
              text: "Test translation",
              baseUrl: requested,
            }),
          );
          expect(response.status).toBe(status);
        }
        expect(fetchImpl).toHaveBeenCalledTimes(status === 200 ? 2 : 0);
      } finally {
        await dispose();
      }
    },
  );

  it("splits long text along paragraph, line, sentence, and surrogate-safe boundaries losslessly", () => {
    const paragraphs = `${"First paragraph sentence. ".repeat(350)}\n\n${"Second paragraph line.\n".repeat(350)}\n\n${"Third paragraph content. ".repeat(350)}`;
    expect(paragraphs.length).toBeGreaterThan(16_000);
    const chunks = splitTextForTranslate(paragraphs, 12_000);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.join("")).toBe(paragraphs);
    for (const chunk of chunks) {
      if (chunk.trim().length > 0) {
        expect(chunk.length).toBeLessThanOrEqual(12_000);
      }
    }

    // Surrogate pairs (emoji) are never split across chunk boundaries.
    const emojiWall = "😀".repeat(25);
    const emojiChunks = splitTextForTranslate(emojiWall, 11);
    expect(emojiChunks.join("")).toBe(emojiWall);
    for (const chunk of emojiChunks) {
      expect(chunk.length % 2).toBe(0);
    }
  });

  it("translates >16,000-char thoughts via chunking and stitching in both LLM and machine modes, while rejecting >200,000 chars", async () => {
    const publicDns: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];
    const llmChunkInputs: string[] = [];
    const machineChunkInputs: string[] = [];

    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("translate.googleapis.com")) {
        const parsed = new URL(url);
        const query = parsed.searchParams.get("q") ?? "";
        machineChunkInputs.push(query);
        return new Response(JSON.stringify([[[`[M:${machineChunkInputs.length}]`, query]]]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ role: string; content: string }>;
      };
      const userText = parsedBody.messages?.find((m) => m.role === "user")?.content ?? "";
      llmChunkInputs.push(userText);
      const tag = userText.startsWith("PARA-1")
        ? "第一段译文"
        : userText.startsWith("PARA-2")
          ? "第二段译文"
          : "第三段译文";
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: tag } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const { handler, dispose } = buildHandler("operate", {
      fetchImpl: fetchSpy,
      dnsLookup: publicDns,
    });
    try {
      const longLlmText = [
        `PARA-1 ${"a".repeat(8_500)}`,
        `PARA-2 ${"b".repeat(8_500)}`,
        `PARA-3 ${"c".repeat(8_500)}`,
      ].join("\n\n");
      expect(longLlmText.length).toBeGreaterThan(25_000);

      const llmRes = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: longLlmText,
          baseUrl: "https://api.example.com/v1",
          model: "gpt-4o-mini",
          apiKey: "sk-test",
        }),
      );
      expect(llmRes.status).toBe(200);
      const llmJson = (await llmRes.json()) as { ok: boolean; translatedText: string };
      expect(llmJson.ok).toBe(true);
      expect(llmChunkInputs).toHaveLength(3);
      for (const chunk of llmChunkInputs) {
        expect(chunk.length).toBeLessThanOrEqual(12_000);
      }
      expect(llmJson.translatedText).toBe("第一段译文\n\n第二段译文\n\n第三段译文");

      const longMachineText = Array.from(
        { length: 14 },
        (_, idx) => `Segment-${idx} ${"x".repeat(1_200)}`,
      ).join("\n\n");
      expect(longMachineText.length).toBeGreaterThan(16_000);

      const machineRes = await handler(
        postJson("/api/custom/translate", {
          mode: "machine",
          text: longMachineText,
        }),
      );
      expect(machineRes.status).toBe(200);
      const machineJson = (await machineRes.json()) as { ok: boolean; translatedText: string };
      expect(machineJson.ok).toBe(true);
      expect(machineChunkInputs.length).toBeGreaterThan(10);
      for (const chunk of machineChunkInputs) {
        expect(chunk.length).toBeLessThanOrEqual(1_400);
      }
      expect(machineJson.translatedText).toContain("[M:1]\n\n[M:2]");

      // Hard anti-DoS cap (>200,000 chars) returns 400 immediately without invoking upstream.
      const fetchCountBeforeCap = fetchSpy.mock.calls.length;
      const hugeRes = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "z".repeat(200_001),
          baseUrl: "https://api.example.com/v1",
          model: "gpt-4o-mini",
          apiKey: "sk-test",
        }),
      );
      expect(hugeRes.status).toBe(400);
      const hugeJson = (await hugeRes.json()) as { ok: boolean; errorCode: string };
      expect(hugeJson).toMatchObject({ ok: false, errorCode: "invalid_request" });
      expect(fetchSpy).toHaveBeenCalledTimes(fetchCountBeforeCap);
    } finally {
      await dispose();
    }
  });

  it("deduplicates concurrent identical translation requests into a single upstream call", async () => {
    let releaseUpstream!: () => void;
    const upstreamStarted = new Promise<void>((resolve) => {
      releaseUpstream = resolve;
    });
    let resolveResponse!: () => void;
    const responseGate = new Promise<void>((resolve) => {
      resolveResponse = resolve;
    });

    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async () => {
      releaseUpstream();
      await responseGate;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "去重后的译文" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const { handler, dispose } = buildHandler("operate", {
      fetchImpl: fetchSpy,
      maxConcurrency: 1,
      maxQueue: 0,
    });
    try {
      const payload = {
        mode: "llm" as const,
        text: "Same thought arriving from three tabs simultaneously",
        baseUrl: "http://127.0.0.1:11434",
        model: "qwen2.5:7b",
      };
      const pending = [
        handler(postJson("/api/custom/translate", payload)),
        handler(postJson("/api/custom/translate", payload)),
        handler(postJson("/api/custom/translate", payload)),
      ];
      await upstreamStarted;
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      resolveResponse();
      const responses = await Promise.all(pending);
      expect(responses.map((res) => res.status)).toEqual([200, 200, 200]);
      const bodies = (await Promise.all(responses.map((res) => res.json()))) as Array<{
        ok: boolean;
        translatedText: string;
      }>;
      expect(bodies.map((b) => b.translatedText)).toEqual([
        "去重后的译文",
        "去重后的译文",
        "去重后的译文",
      ]);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      await dispose();
    }
  });

  it.live(
    "keeps shared in-flight upstream alive when one deduplicated caller cancels, and aborts only when all callers cancel",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const capturedSignals: AbortSignal[] = [];
          const fetchStarted1 = yield* Deferred.make<void>();
          let releaseFetch1!: () => void;
          const fetch1Gate = new Promise<void>((resolve) => {
            releaseFetch1 = resolve;
          });
          const fetchStarted2 = yield* Deferred.make<void>();
          const upstreamAborted2 = yield* Deferred.make<void>();
          const interruptedA = yield* Deferred.make<void>();
          let interruptCount = 0;
          let onNextAdmission: (() => void) | undefined;

          const fetchSpy = vi.fn<typeof fetch>().mockImplementation((_input, init) => {
            const callIndex = capturedSignals.length + 1;
            const signal = init?.signal;
            if (signal) capturedSignals.push(signal);
            if (callIndex === 1) {
              Deferred.doneUnsafe(fetchStarted1, Effect.void);
              return fetch1Gate.then(
                () =>
                  new Response(
                    JSON.stringify({
                      choices: [{ message: { content: "共享调用未被单方取消中断" } }],
                    }),
                    { status: 200, headers: { "content-type": "application/json" } },
                  ),
              );
            }
            Deferred.doneUnsafe(fetchStarted2, Effect.void);
            return new Promise<Response>((_resolve, reject) => {
              signal?.addEventListener(
                "abort",
                () => {
                  Deferred.doneUnsafe(upstreamAborted2, Effect.void);
                  reject(new DOMException("Aborted", "AbortError"));
                },
                { once: true },
              );
            });
          });

          const post = yield* buildServerClient(
            "operate",
            {
              fetchImpl: fetchSpy,
              maxConcurrency: 2,
              timeoutMs: 30_000,
            },
            {
              onEnterGate: () => onNextAdmission?.(),
              onServerInterrupt: () => {
                interruptCount += 1;
                if (interruptCount === 1) {
                  Deferred.doneUnsafe(interruptedA, Effect.void);
                }
              },
            },
          );

          // Case 1: Caller A cancels while Caller B is still waiting -> upstream must NOT abort.
          const body1 = {
            mode: "llm",
            text: "Shared dedup survival test",
            baseUrl: "http://127.0.0.1:11434",
            model: "qwen2.5:7b",
          };
          const fiberA = yield* post("/api/custom/translate", body1).pipe(Effect.forkChild);
          yield* Deferred.await(fetchStarted1);
          const admittedB = yield* Deferred.make<void>();
          onNextAdmission = () => Deferred.doneUnsafe(admittedB, Effect.void);
          const fiberB = yield* post("/api/custom/translate", body1).pipe(Effect.forkChild);
          yield* Deferred.await(admittedB);
          onNextAdmission = undefined;

          yield* Fiber.interrupt(fiberA);
          yield* Deferred.await(interruptedA);
          expect(capturedSignals[0]?.aborted).toBe(false);

          releaseFetch1();
          const responseB = yield* Fiber.join(fiberB);
          expect(responseB.status).toBe(200);
          const jsonB = (yield* responseB.json) as { ok: boolean; translatedText: string };
          expect(jsonB).toMatchObject({ ok: true, translatedText: "共享调用未被单方取消中断" });
          expect(fetchSpy).toHaveBeenCalledTimes(1);

          // Case 2: Both callers cancel -> upstream aborts immediately.
          const body2 = {
            mode: "llm",
            text: "Shared dedup full cancellation test",
            baseUrl: "http://127.0.0.1:11434",
            model: "qwen2.5:7b",
          };
          const fiberC = yield* post("/api/custom/translate", body2).pipe(Effect.forkChild);
          yield* Deferred.await(fetchStarted2);
          const admittedD = yield* Deferred.make<void>();
          onNextAdmission = () => Deferred.doneUnsafe(admittedD, Effect.void);
          const fiberD = yield* post("/api/custom/translate", body2).pipe(Effect.forkChild);
          yield* Deferred.await(admittedD);
          onNextAdmission = undefined;

          yield* Fiber.interrupt(fiberC);
          expect(capturedSignals[1]?.aborted).toBe(false);
          yield* Fiber.interrupt(fiberD);
          yield* Deferred.await(upstreamAborted2);
          expect(capturedSignals[1]?.aborted).toBe(true);
        }),
      ),
  );

  it("caches successful translations by SHA-256 content hash with LRU eviction, TTL expiry, no error caching, and auth enforcement", async () => {
    let nowMs = 10_000;
    let shouldFail = false;
    let upstreamCount = 0;

    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      upstreamCount += 1;
      if (shouldFail) {
        return new Response("upstream failure", { status: 500 });
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ role: string; content: string }>;
      };
      const text = body.messages?.find((m) => m.role === "user")?.content ?? "";
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: `译:${text.trim()}#${upstreamCount}` } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const routeOptions: ThoughtTranslateRouteOptions = {
      fetchImpl: fetchSpy,
      cacheMaxEntries: 2,
      cacheTtlMs: 5_000,
      now: () => nowMs,
    };
    const operateServices = buildServicesLayer("operate");
    const unauthServices = buildServicesLayer("none");
    const sharedRoutes = makeThoughtTranslateRoutes(routeOptions);
    const authed = HttpRouter.toWebHandler(
      sharedRoutes.pipe(HttpRouter.provideRequest(operateServices)),
      { disableLogger: true },
    );
    const unauth = HttpRouter.toWebHandler(
      sharedRoutes.pipe(HttpRouter.provideRequest(unauthServices)),
      { disableLogger: true },
    );

    try {
      // 1. Miss -> populates cache.
      const resA1 = await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought A\r\nLine 2",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect(resA1.status).toBe(200);
      expect(await resA1.json()).toMatchObject({
        ok: true,
        cached: false,
        translatedText: "译:Thought A\r\nLine 2#1",
      });

      // 2. Hit with normalized newline/trim -> returns cached: true without calling upstream.
      const resA2 = await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "  Thought A\nLine 2  ",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect(resA2.status).toBe(200);
      expect(await resA2.json()).toMatchObject({
        ok: true,
        cached: true,
        translatedText: "译:Thought A\r\nLine 2#1",
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // 3. Unauthenticated request for the exact same cached text MUST still fail with 401.
      const resUnauth = await unauth.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought A\nLine 2",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect(resUnauth.status).toBe(401);

      // 4. LRU order check (capacity 2): insert B, touch A, insert C -> B is evicted, A stays cached.
      await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought B",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // Touch A so B becomes least-recently-used.
      const touchA = await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought A\nLine 2",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect((await touchA.json()) as Record<string, unknown>).toMatchObject({ cached: true });

      await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought C",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      // A must still hit cache; B must miss (evicted).
      const checkA = await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought A\nLine 2",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect((await checkA.json()) as Record<string, unknown>).toMatchObject({ cached: true });
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      const checkB = await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought B",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect((await checkB.json()) as Record<string, unknown>).toMatchObject({ cached: false });
      expect(fetchSpy).toHaveBeenCalledTimes(4);

      // 5. Failed upstream responses are never cached.
      shouldFail = true;
      const failedRes = await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought Fail",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect(failedRes.status).toBe(502);
      shouldFail = false;
      const recoveredRes = await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought Fail",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect(recoveredRes.status).toBe(200);
      expect((await recoveredRes.json()) as Record<string, unknown>).toMatchObject({
        cached: false,
      });

      // 6. TTL expiration causes a fresh upstream call.
      nowMs += 6_000;
      const afterTtl = await authed.handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Thought Fail",
          baseUrl: "http://127.0.0.1:11434",
          model: "qwen2.5:7b",
        }),
      );
      expect(afterTtl.status).toBe(200);
      expect((await afterTtl.json()) as Record<string, unknown>).toMatchObject({ cached: false });

      const translate = async (
        text: string,
        options?: { forceRetry?: boolean; isStreaming?: boolean },
      ) => {
        const response = await authed.handler(
          postJson("/api/custom/translate", {
            mode: "llm",
            text,
            baseUrl: "http://127.0.0.1:11434",
            model: "qwen2.5:7b",
            ...options,
          }),
        );
        expect(response.status).toBe(200);
        return response.json();
      };
      expect(await translate("Thought Fail", { forceRetry: true })).toMatchObject({
        cached: false,
      });
      expect(await translate("Thought Fail")).toMatchObject({ cached: true });
      expect(
        await translate("Streaming snapshot", { forceRetry: true, isStreaming: true }),
      ).toMatchObject({ cached: false });
      expect(await translate("Streaming snapshot")).toMatchObject({ cached: false });
    } finally {
      await authed.dispose();
      await unauth.dispose();
    }
  });

  it("reuses explicit and auto-discovered custom relay provider instances via ServerSettings + SecretResolver with SSRF checks", async () => {
    const publicDns: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];
    const seenRequests: Array<{
      url: string;
      auth: string | null;
      xApiKey: string | null;
      model: string;
    }> = [];

    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      seenRequests.push({
        url,
        auth: headers.get("Authorization"),
        xApiKey: headers.get("x-api-key"),
        model: parsedBody.model ?? "",
      });
      if (url.endsWith("/v1/messages")) {
        return new Response(
          JSON.stringify({
            content: [{ type: "text", text: "Anthropic 中转站翻译结果" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "OpenAI 中转站翻译结果" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const relayDisabledId = ProviderInstanceId.make("relay-disabled");
    const relayOpenAiId = ProviderInstanceId.make("relay-openai");
    const relayClaudeId = ProviderInstanceId.make("relay-claude");
    const relayCodexId = ProviderInstanceId.make("relay-codex");
    const relaySsrfId = ProviderInstanceId.make("relay-ssrf");
    const relayNoKeyId = ProviderInstanceId.make("relay-no-key");
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [relayDisabledId]: {
          driver: ProviderDriverKind.make("customApi"),
          displayName: "Disabled Relay",
          enabled: false,
          config: {
            enabled: false,
            protocol: "openai-compatible",
            baseUrl: "https://disabled.example.com/v1",
            apiKey: "sk-disabled",
            customModels: ["disabled-model"],
          },
        },
        [relayOpenAiId]: {
          driver: ProviderDriverKind.make("customApi"),
          displayName: "My OpenAI Relay",
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://relay.example.com/v1",
            apiKey: {
              $t3Secret: 1,
              provider: SecretProviderId.make("env"),
              reference: "RELAY_OPENAI_KEY",
            },
            customModels: [{ slug: "deepseek-chat" }],
          },
        },
        [relayClaudeId]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          displayName: "Claude Relay",
          enabled: true,
          config: {
            enabled: true,
            customApiBaseUrl: "https://claude-relay.example.com",
            customApiKey: {
              $t3Secret: 1,
              provider: SecretProviderId.make("env"),
              reference: "RELAY_CLAUDE_KEY",
            },
            customApiAuthMode: "api-key",
            customModels: ["claude-3-5-haiku"],
          },
        },
        [relayCodexId]: {
          driver: ProviderDriverKind.make("codex"),
          displayName: "Codex Relay",
          enabled: true,
          config: {
            enabled: true,
            setupMode: "existing",
            customApiBaseUrl: "https://codex-relay.example.com/v1",
            customApiKey: "sk-codex-relay",
            customModels: ["gpt-4.1-mini"],
          },
        },
        [relaySsrfId]: {
          driver: ProviderDriverKind.make("customApi"),
          displayName: "SSRF Relay",
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "http://169.254.169.254/v1",
            apiKey: "sk-ssrf",
            customModels: ["gpt-4o-mini"],
          },
        },
        [relayNoKeyId]: {
          driver: ProviderDriverKind.make("customApi"),
          displayName: "No Key Relay",
          enabled: true,
          config: {
            enabled: true,
            protocol: "openai-compatible",
            baseUrl: "https://nokey.example.com/v1",
            apiKey: "",
            customModels: ["gpt-4o-mini"],
          },
        },
      },
    };

    const { handler, dispose } = buildHandlerWithRelayServices({
      settings,
      secrets: {
        RELAY_OPENAI_KEY: "sk-secret-openai-relay",
        RELAY_CLAUDE_KEY: "sk-secret-claude-relay",
      },
      options: { fetchImpl: fetchSpy, dnsLookup: publicDns },
    });

    try {
      // 1. Auto-fallback picks enabled customApi (skipping disabled one) and resolves SecretReference.
      const autoRes = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Auto relay fallback thought",
        }),
      );
      expect(autoRes.status).toBe(200);
      expect(await autoRes.json()).toMatchObject({
        ok: true,
        translatedText: "OpenAI 中转站翻译结果",
      });

      // 2. Explicit providerInstanceId for claudeAgent custom relay uses Anthropic /v1/messages & x-api-key.
      const claudeRes = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "Anthropic relay thought",
          providerInstanceId: "relay-claude",
        }),
      );
      expect(claudeRes.status).toBe(200);
      expect(await claudeRes.json()).toMatchObject({
        ok: true,
        translatedText: "Anthropic 中转站翻译结果",
      });

      // 3. Explicit instanceId alias for codex custom relay works on /diagnose as well.
      const codexDiagRes = await handler(
        postJson("/api/custom/translate/diagnose", {
          mode: "llm",
          instanceId: "relay-codex",
        }),
      );
      expect(codexDiagRes.status).toBe(200);
      expect(await codexDiagRes.json()).toMatchObject({
        ok: true,
        target: "https://codex-relay.example.com/v1/chat/completions",
      });

      expect(seenRequests).toEqual([
        {
          url: "https://relay.example.com/v1/chat/completions",
          auth: "Bearer sk-secret-openai-relay",
          xApiKey: null,
          model: "deepseek-chat",
        },
        {
          url: "https://claude-relay.example.com/v1/messages",
          auth: null,
          xApiKey: "sk-secret-claude-relay",
          model: "claude-3-5-haiku",
        },
        {
          url: "https://codex-relay.example.com/v1/chat/completions",
          auth: "Bearer sk-codex-relay",
          xApiKey: null,
          model: "gpt-4.1-mini",
        },
      ]);

      // 4. Explicit unknown, disabled, missing-key, or baseUrl-override instances return clear 400 errors.
      for (const badBody of [
        { mode: "llm", text: "Hello", providerInstanceId: "does-not-exist" },
        { mode: "llm", text: "Hello", providerInstanceId: "relay-disabled" },
        { mode: "llm", text: "Hello", providerInstanceId: "relay-no-key" },
        {
          mode: "llm",
          text: "Hello",
          providerInstanceId: "relay-openai",
          baseUrl: "https://evil.example.com/v1",
        },
      ]) {
        const badRes = await handler(postJson("/api/custom/translate", badBody));
        expect(badRes.status).toBe(400);
        expect(await badRes.json()).toMatchObject({ ok: false, errorCode: "invalid_request" });
      }

      // 5. Saved custom relay targeting metadata IP is blocked by validateUpstreamTargetUrl (SSRF).
      const ssrfRes = await handler(
        postJson("/api/custom/translate", {
          mode: "llm",
          text: "SSRF probe",
          providerInstanceId: "relay-ssrf",
        }),
      );
      expect(ssrfRes.status).toBe(400);
      expect(await ssrfRes.json()).toMatchObject({ ok: false, errorCode: "ssrf_blocked" });
      expect(fetchSpy).toHaveBeenCalledTimes(3);
    } finally {
      await dispose();
    }
  });
});
