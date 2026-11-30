import { expect, it } from "@effect/vitest";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http";
import { describe, vi } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";
import {
  PersonalSyncService,
  type PersonalSyncThoughtTranslatorCredentials,
} from "./personalSyncService.ts";
import {
  makeThoughtTranslateRoutes,
  normalizeLlmEndpointUrl,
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
