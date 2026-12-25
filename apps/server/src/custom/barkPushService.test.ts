// @effect-diagnostics nodeBuiltinImport:off - Bark push tests require temporary state directories and filesystem assertions.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as EffectNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  DEFAULT_NOTIFICATION_EVENTS,
  LEGACY_NOTIFICATION_EVENTS,
  EnvironmentId,
  MilestoneId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { afterEach, describe, vi } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { makeBarkPushRoutes } from "./barkPushRoute.ts";
import {
  BarkPushService,
  BarkPushValidationError,
  buildGlimmerBarkIconUrlFromOrigin,
  formatBarkNetworkError,
  layerMilestoneDispatcher,
  layerWithOptions as serviceLayerWithOptions,
  makeBarkPushServiceForDir as makeServiceForDir,
  mapMilestoneToBarkNotification,
  maskBarkServerUrl,
  normalizeBarkIconUrl,
  validateBarkServerUrl,
} from "./barkPushService.ts";

const secretLayer = (stateDir: string) =>
  ServerSecretStore.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(ServerConfig.ServerConfig, {
          secretsDir: NodePath.join(stateDir, "secrets"),
        } as ServerConfig.ServerConfig["Service"]),
        NodeServices.layer,
        EffectNodeCrypto.layer,
      ),
    ),
  );
const layerWithOptions = (options: Parameters<typeof serviceLayerWithOptions>[0]) =>
  serviceLayerWithOptions(options).pipe(Layer.provide(secretLayer(options.stateDir)));
const makeBarkPushServiceForDir = (
  stateDir: string,
  options: Parameters<typeof makeServiceForDir>[1],
) => makeServiceForDir(stateDir, options).pipe(Effect.provide(secretLayer(stateDir)));

const tempDirs: string[] = [];

async function makeTempStateDir(): Promise<string> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "stardust-bark-push-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

describe("validateBarkServerUrl & maskBarkServerUrl", () => {
  it("normalizes valid http/https Bark URLs and strips trailing slashes", () => {
    expect(validateBarkServerUrl("https://api.day.app/MyDeviceKey123")).toBe(
      "https://api.day.app/MyDeviceKey123",
    );
    expect(validateBarkServerUrl("  https://api.day.app/MyDeviceKey123///  ")).toBe(
      "https://api.day.app/MyDeviceKey123",
    );
    expect(validateBarkServerUrl("http://bark.example.com:8080/push/my_key/")).toBe(
      "http://bark.example.com:8080/push/my_key",
    );
    expect(validateBarkServerUrl("https://1.1.1.1/key-abc/")).toBe("https://1.1.1.1/key-abc");
  });

  it("rejects invalid URLs, missing device keys, credentials, query strings, and SSRF targets", () => {
    const invalidUrls = [
      "",
      "   ",
      "not-a-url",
      "ftp://api.day.app/mykey",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "https://api.day.app",
      "https://api.day.app/",
      "https://api.day.app///",
      "https://api.day.app/%20",
      "https://api.day.app/..",
      "https://api.day.app//mykey",
      "https://user:pass@api.day.app/mykey",
      "https://api.day.app/mykey?sound=bell",
      "https://api.day.app/mykey#section",
      // SSRF: loopback, private ranges, cloud metadata, local/internal domains
      "http://localhost/mykey",
      "http://127.0.0.1:8080/mykey",
      "http://[::1]/mykey",
      "http://10.0.0.5/mykey",
      "http://172.16.0.5/mykey",
      "http://192.168.1.10/mykey",
      "http://169.254.169.254/latest/meta-data",
      "https://metadata.google.internal/mykey",
      "https://bark.local/mykey",
      "https://bark.internal/mykey",
    ];

    for (const candidate of invalidUrls) {
      expect(() => validateBarkServerUrl(candidate)).toThrow(BarkPushValidationError);
    }
  });

  it("masks device key while preserving host and path prefix", () => {
    expect(maskBarkServerUrl("https://api.day.app/Ab123456789Xy")).toBe(
      "https://api.day.app/Ab***Xy",
    );
    expect(maskBarkServerUrl("https://bark.example.com/prefix/short")).toBe(
      "https://bark.example.com/prefix/***",
    );
    expect(maskBarkServerUrl("")).toBe("");
  });
});

describe("BarkPushService persistence, delivery, retry & safety", () => {
  it.effect("migrates an existing device URL and rolls back a failed config write", () =>
    Effect.gen(function* () {
      const stateDir = yield* Effect.promise(() => makeTempStateDir());
      const configFile = NodePath.join(stateDir, "bark-push.json");
      const secretFile = NodePath.join(stateDir, "secrets", "bark-push-url.bin");
      const url = "https://api.day.app/LegacyDeviceKey";
      yield* Effect.promise(() =>
        NodeFSP.writeFile(configFile, JSON.stringify({ enabled: true, serverUrl: url })),
      );
      const service = yield* makeBarkPushServiceForDir(stateDir, {});
      expect((yield* service.getConfig).notificationEvents).toEqual(LEGACY_NOTIFICATION_EVENTS);
      expect((yield* service.getConfig).serverUrl).toBe(url);
      expect(yield* Effect.promise(() => NodeFSP.readFile(secretFile, "utf8"))).toBe(url);
      expect(yield* Effect.promise(() => NodeFSP.readFile(configFile, "utf8"))).not.toContain(url);

      yield* Effect.promise(async () => {
        await NodeFSP.rename(configFile, configFile + ".backup");
        await NodeFSP.mkdir(configFile);
      });
      const failure = yield* service
        .saveConfig({
          enabled: true,
          serverUrl: "https://api.day.app/ReplacementKey",
        })
        .pipe(Effect.flip);
      expect(failure._tag).toBe("BarkPushPersistenceError");
      expect((yield* service.getConfig).serverUrl).toBe(url);
      expect(yield* Effect.promise(() => NodeFSP.readFile(secretFile, "utf8"))).toBe(url);
    }),
  );

  it.effect(
    "persists config in bark-push.json across restarts and handles invalid disk files",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const fetchMock: typeof fetch = vi.fn(
          async () =>
            new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 }),
        );

        const savedUpdatedAt = yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const initial = yield* service.getConfig;
          expect(initial.enabled).toBe(false);
          expect(initial.configured).toBe(false);
          expect(initial.notificationEvents).toEqual(DEFAULT_NOTIFICATION_EVENTS);
          expect(initial.serverUrl).toBe("");

          // Enabling without a serverUrl must fail validation.
          const emptyErr = yield* service
            .saveConfig({ enabled: true, serverUrl: "   " })
            .pipe(Effect.flip);
          expect(emptyErr).toBeInstanceOf(BarkPushValidationError);

          const saved = yield* service.saveConfig({
            enabled: true,
            serverUrl: "https://api.day.app/MyKey987654///",
            notificationEvents: { ...DEFAULT_NOTIFICATION_EVENTS, approval: false },
          });
          expect(saved.enabled).toBe(true);
          expect(saved.configured).toBe(true);
          expect(saved.serverUrl).toBe("https://api.day.app/MyKey987654");
          expect(saved.maskedUrl).toBe("https://api.day.app/My***54");
          expect(saved.updatedAt.length).toBeGreaterThan(0);
          return saved.updatedAt;
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: fetchMock })));

        const rawFile = yield* Effect.promise(() =>
          NodeFSP.readFile(NodePath.join(stateDir, "bark-push.json"), "utf8"),
        );
        const parsedFile = JSON.parse(rawFile) as Record<string, unknown>;
        expect(parsedFile).toEqual({
          enabled: true,
          updatedAt: savedUpdatedAt,
          notificationEvents: { ...DEFAULT_NOTIFICATION_EVENTS, approval: false },
        });

        // Second instance reloads persisted config from disk.
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const reloaded = yield* service.getConfig;
          expect(reloaded.enabled).toBe(true);
          expect(reloaded.configured).toBe(true);
          expect(reloaded.serverUrl).toBe("https://api.day.app/MyKey987654");
          expect(reloaded.updatedAt).toBe(savedUpdatedAt);
          expect(reloaded.notificationEvents.approval).toBe(false);

          // Disabling with empty URL is allowed to clear configuration.
          const cleared = yield* service.saveConfig({ enabled: false, serverUrl: "" });
          expect(cleared.enabled).toBe(false);
          expect(cleared.notificationEvents).toEqual(reloaded.notificationEvents);
          expect(cleared.configured).toBe(false);
          expect(cleared.serverUrl).toBe("");
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: fetchMock })));

        // Corrupted JSON or tampered SSRF URL on disk degrades safely without crashing.
        yield* Effect.promise(() =>
          NodeFSP.writeFile(NodePath.join(stateDir, "bark-push.json"), "{broken json", "utf8"),
        );
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const cfg = yield* service.getConfig;
          expect(cfg.enabled).toBe(false);
          expect(cfg.configured).toBe(false);
          expect(cfg.serverUrl).toBe("");
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: fetchMock })));

        yield* Effect.promise(() =>
          NodeFSP.writeFile(
            NodePath.join(stateDir, "bark-push.json"),
            JSON.stringify({
              enabled: true,
              serverUrl: "http://127.0.0.1/ssrf",
              updatedAt: "2026-01-01T00:00:00.000Z",
            }),
            "utf8",
          ),
        );
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const cfg = yield* service.getConfig;
          expect(cfg.enabled).toBe(false);
          expect(cfg.configured).toBe(false);
          expect(cfg.serverUrl).toBe("");
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: fetchMock })));
      }),
  );

  it.effect(
    "does not send any HTTP request when disabled, and sends expected JSON payload when enabled",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const calls: Array<{
          readonly url: string;
          readonly init: RequestInit | undefined;
          readonly body: Record<string, unknown>;
        }> = [];
        const fetchMock: typeof fetch = vi.fn(async (input, init) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          calls.push({ url, init, body });
          return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
        });

        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          yield* service.saveConfig({
            enabled: false,
            serverUrl: "https://api.day.app/MyDeviceKey88",
          });

          const disabledSend = yield* service.send({
            title: "任务已完成",
            body: "测试标题",
            url: "glimmer://thread/env-1/thread-1",
          });
          expect(disabledSend.ok).toBe(false);
          expect(disabledSend.statusCode).toBeNull();

          const disabledTest = yield* service.sendTest;
          expect(disabledTest.ok).toBe(false);
          expect(calls.length).toBe(0);

          yield* service.saveConfig({
            enabled: true,
            serverUrl: "https://api.day.app/MyDeviceKey88/",
          });
          const testResult = yield* service.sendTest;
          expect(testResult).toEqual({ ok: true, statusCode: 200 });
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: fetchMock })));

        expect(calls.length).toBe(1);
        expect(calls[0]!.url).toBe("https://api.day.app/MyDeviceKey88");
        expect(calls[0]!.init?.method).toBe("POST");
        expect(calls[0]!.init?.redirect).toBe("error");
        expect(calls[0]!.body).toEqual({
          title: "微光 Bark 推送测试",
          body: "锁屏推送通道已打通，点击通知可直接打开微光。",
          group: "微光",
          url: "glimmer://",
          isArchive: 1,
        });
      }),
  );

  it.effect(
    "attaches Glimmer icon from Tailscale/origin resolver and respects bark-push.json iconUrl override",
    () =>
      Effect.gen(function* () {
        expect(
          buildGlimmerBarkIconUrlFromOrigin("https://desktop-gkl51mt.tailf7574f.ts.net/foo"),
        ).toBe("https://desktop-gkl51mt.tailf7574f.ts.net/apple-touch-icon.png");
        expect(normalizeBarkIconUrl("http://127.0.0.1:3773/apple-touch-icon.png")).toBeUndefined();

        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const sentBodies: Array<Record<string, unknown>> = [];
        const fetchMock: typeof fetch = vi.fn(async (_input, init) => {
          sentBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
          return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
        });

        // 1) Uses dynamically resolved Tailscale HTTPS origin icon when bark-push.json has no iconUrl.
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          yield* service.saveConfig({
            enabled: true,
            serverUrl: "https://api.day.app/IconTestKey1",
          });
          const res = yield* service.sendTest;
          expect(res).toEqual({ ok: true, statusCode: 200 });
        }).pipe(
          Effect.provide(
            layerWithOptions({
              stateDir,
              fetchImpl: fetchMock,
              resolveDefaultIconUrl: () =>
                Effect.succeed("https://desktop-gkl51mt.tailf7574f.ts.net/apple-touch-icon.png"),
            }),
          ),
        );
        expect(sentBodies[0]?.icon).toBe(
          "https://desktop-gkl51mt.tailf7574f.ts.net/apple-touch-icon.png",
        );

        // 2) Explicit iconUrl in bark-push.json takes precedence and is preserved across saveConfig.
        yield* Effect.promise(() =>
          NodeFSP.writeFile(
            NodePath.join(stateDir, "bark-push.json"),
            JSON.stringify({
              enabled: true,
              serverUrl: "https://api.day.app/IconTestKey1",
              iconUrl: "https://cdn.example.com/glimmer-icon.png",
              updatedAt: "2026-11-29T10:00:00.000Z",
            }),
            "utf8",
          ),
        );
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          yield* service.saveConfig({
            enabled: true,
            serverUrl: "https://api.day.app/IconTestKey2",
          });
          const res = yield* service.sendTest;
          expect(res).toEqual({ ok: true, statusCode: 200 });
        }).pipe(
          Effect.provide(
            layerWithOptions({
              stateDir,
              fetchImpl: fetchMock,
              resolveDefaultIconUrl: () =>
                Effect.succeed("https://desktop-gkl51mt.tailf7574f.ts.net/apple-touch-icon.png"),
            }),
          ),
        );
        expect(sentBodies[1]?.icon).toBe("https://cdn.example.com/glimmer-icon.png");
      }),
  );

  it.effect(
    "retries once on network failure or timeout, does not retry HTTP 4xx, and blocks SSRF DNS",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());

        // 1) Transient network error -> succeeds on retry #1.
        let networkAttempts = 0;
        const flakyNetworkFetch: typeof fetch = vi.fn(async () => {
          networkAttempts += 1;
          if (networkAttempts === 1) {
            throw new Error("ECONNRESET");
          }
          return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
        });

        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          yield* service.saveConfig({
            enabled: true,
            serverUrl: "https://api.day.app/RetryKey1",
          });
          const result = yield* service.sendTest;
          expect(result).toEqual({ ok: true, statusCode: 200 });
          expect(networkAttempts).toBe(2);
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: flakyNetworkFetch })));

        // 2) Timeout abort on attempt #1 -> succeeds on retry #1.
        let timeoutAttempts = 0;
        const slowThenOkFetch: typeof fetch = vi.fn(async (_input, init) => {
          timeoutAttempts += 1;
          if (timeoutAttempts === 1) {
            return await new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => {
                reject(new Error("aborted"));
              });
            });
          }
          return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
        });

        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const result = yield* service.sendTest;
          expect(result).toEqual({ ok: true, statusCode: 200 });
          expect(timeoutAttempts).toBe(2);
        }).pipe(
          Effect.provide(
            layerWithOptions({
              stateDir,
              fetchImpl: slowThenOkFetch,
              timeoutMs: 60,
            }),
          ),
        );

        // 3) Persistent network error -> tries exactly twice and fails cleanly.
        let alwaysFailAttempts = 0;
        const alwaysFailFetch: typeof fetch = vi.fn(async () => {
          alwaysFailAttempts += 1;
          throw new Error("socket hang up");
        });

        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const result = yield* service.sendTest;
          expect(result.ok).toBe(false);
          expect(result.statusCode).toBeNull();
          expect(result.error).toContain("socket hang up");
          expect(alwaysFailAttempts).toBe(2);
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: alwaysFailFetch })));

        // 4) HTTP 400 client error -> no retry, preserves status code & Bark error message.
        let clientErrorAttempts = 0;
        const clientErrorFetch: typeof fetch = vi.fn(async () => {
          clientErrorAttempts += 1;
          return new Response(
            JSON.stringify({ code: 400, message: "failed to get device token" }),
            {
              status: 400,
            },
          );
        });

        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const result = yield* service.sendTest;
          expect(result.ok).toBe(false);
          expect(result.statusCode).toBe(400);
          expect(result.error).toContain("failed to get device token");
          expect(clientErrorAttempts).toBe(1);
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: clientErrorFetch })));

        // 5) DNS resolving to private/metadata IP is blocked before fetch is called.
        const blockedFetch = vi.fn(async () => new Response("ok", { status: 200 }));
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const result = yield* service.sendTest;
          expect(result.ok).toBe(false);
          expect(result.statusCode).toBeNull();
          expect(result.error).toContain("已拦截");
          expect(blockedFetch).not.toHaveBeenCalled();
        }).pipe(
          Effect.provide(
            layerWithOptions({
              stateDir,
              fetchImpl: blockedFetch,
              dnsLookup: async () => [{ address: "169.254.169.254", family: 4 }],
            }),
          ),
        );

        // 6) Clash/Surge TUN Fake-IP (198.18.0.0/15) DNS resolution is allowed.
        const fakeIpFetch = vi.fn(
          async () =>
            new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 }),
        );
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const result = yield* service.sendTest;
          expect(result).toEqual({ ok: true, statusCode: 200 });
          expect(fakeIpFetch).toHaveBeenCalledTimes(1);
        }).pipe(
          Effect.provide(
            layerWithOptions({
              stateDir,
              fetchImpl: fakeIpFetch,
              dnsLookup: async () => [{ address: "198.18.0.42", family: 4 }],
            }),
          ),
        );

        // 7) Redirect errors and 3xx responses fail immediately without retry.
        const redirectThrowFetch = vi.fn(async () => {
          throw new TypeError("fetch failed", { cause: new TypeError("unexpected redirect") });
        });
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const result = yield* service.sendTest;
          expect(result.ok).toBe(false);
          expect(result.statusCode).toBeNull();
          expect(result.error).toContain("重定向");
          expect(redirectThrowFetch).toHaveBeenCalledTimes(1);
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: redirectThrowFetch })));

        const redirectStatusFetch = vi.fn(
          async () =>
            new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } }),
        );
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const result = yield* service.sendTest;
          expect(result.ok).toBe(false);
          expect(result.statusCode).toBe(302);
          expect(result.error).toContain("重定向");
          expect(redirectStatusFetch).toHaveBeenCalledTimes(1);
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: redirectStatusFetch })));
      }),
  );

  it.effect(
    "unwraps nested fetch cause codes into actionable Chinese diagnostics instead of bare 'fetch failed'",
    () =>
      Effect.gen(function* () {
        const url = "https://api.day.app/TestDeviceKey99";
        const makeCauseError = (code: string, msg = "connect error") => {
          const inner = Object.assign(new Error(msg), { code });
          return new TypeError("fetch failed", { cause: inner });
        };

        // Direct formatter assertions covering common undici/Node network errors
        const timeoutMsg = formatBarkNetworkError(
          makeCauseError("UND_ERR_CONNECT_TIMEOUT", "Connect Timeout Error"),
          url,
        );
        expect(timeoutMsg).toContain("api.day.app");
        expect(timeoutMsg).toContain("超时");
        expect(timeoutMsg).not.toContain("fetch failed");

        const nestedTimeout = new TypeError("fetch failed", {
          cause: new Error("outer", {
            cause: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }),
          }),
        });
        expect(formatBarkNetworkError(nestedTimeout, url)).toContain("超时");

        const resetMsg = formatBarkNetworkError(makeCauseError("ECONNRESET"), url);
        expect(resetMsg).toContain("api.day.app");
        expect(resetMsg).toContain("断开");
        expect(resetMsg).not.toContain("fetch failed");

        const refusedMsg = formatBarkNetworkError(makeCauseError("ECONNREFUSED"), url);
        expect(refusedMsg).toContain("api.day.app");
        expect(refusedMsg).toContain("拒绝连接");

        const dnsMsg = formatBarkNetworkError(makeCauseError("ENOTFOUND"), url);
        expect(dnsMsg).toContain("api.day.app");
        expect(dnsMsg).toContain("无法解析");

        const certMsg = formatBarkNetworkError(makeCauseError("CERT_HAS_EXPIRED"), url);
        expect(certMsg).toContain("api.day.app");
        expect(certMsg).toContain("证书");

        const bareFetchFailedMsg = formatBarkNetworkError(new TypeError("fetch failed"), url);
        expect(bareFetchFailedMsg).toContain("api.day.app");
        expect(bareFetchFailedMsg).not.toContain("fetch failed");

        // End-to-end delivery with undici UND_ERR_CONNECT_TIMEOUT returns friendly Chinese error.
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const timeoutFetch: typeof fetch = vi.fn(async () => {
          throw makeCauseError("UND_ERR_CONNECT_TIMEOUT", "Connect Timeout Error");
        });
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          yield* service.saveConfig({ enabled: true, serverUrl: url });
          const res = yield* service.sendTest;
          expect(res.ok).toBe(false);
          expect(res.statusCode).toBeNull();
          expect(res.error).toContain("api.day.app");
          expect(res.error).toContain("超时");
          expect(res.error).not.toContain("fetch failed");
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: timeoutFetch })));
      }),
  );
});

describe("MilestoneHub Bark Push dispatcher", () => {
  it("maps actionable milestones to thread links and skips intermediate workflow and child results", () => {
    const base = {
      id: MilestoneId.make("m-bark-1"),
      occurredAt: "2026-11-29T04:00:00.000Z",
      projectId: null,
      threadId: ThreadId.make("thread/42"),
      parentThreadId: null,
      actor: { type: "agent" as const },
      isSubagentChild: false,
    };

    const completed = mapMilestoneToBarkNotification(
      { ...base, type: "thread.run_settled", runId: RunId.make("r-1"), outcome: "completed" },
      { environmentId: "env main", threadTitle: "整理 Bark 锁屏推送" },
    );
    expect(completed).toEqual({
      title: "任务已完成",
      body: "整理 Bark 锁屏推送",
      url: "glimmer://thread/env%20main/thread%2F42",
    });

    const failed = mapMilestoneToBarkNotification(
      { ...base, type: "thread.run_settled", runId: RunId.make("r-2"), outcome: "failed" },
      { environmentId: "env-main", threadTitle: null },
    );
    expect(failed).toEqual({
      title: "任务执行失败",
      body: "点击查看会话详情",
      url: "glimmer://thread/env-main/thread%2F42",
    });

    const approval = mapMilestoneToBarkNotification(
      {
        ...base,
        type: "thread.needs_input",
        requestId: RuntimeRequestId.make("req-1"),
        kind: "approval",
      },
      { environmentId: "env-main", threadTitle: "执行数据库变更" },
    );
    expect(approval?.title).toBe("需要你的审批");

    const userInput = mapMilestoneToBarkNotification(
      {
        ...base,
        type: "thread.needs_input",
        requestId: RuntimeRequestId.make("req-2"),
        kind: "user_input",
      },
      { environmentId: "env-main", threadTitle: "确认发布版本" },
    );
    expect(userInput?.title).toBe("等待你的回复");

    const subagent = mapMilestoneToBarkNotification(
      {
        ...base,
        isSubagentChild: true,
        type: "thread.run_settled",
        runId: RunId.make("r-3"),
        outcome: "completed",
      },
      { environmentId: "env-main", threadTitle: "子代理任务" },
    );
    expect(subagent).toBeNull();
    expect(
      mapMilestoneToBarkNotification(
        {
          ...base,
          workflowRunId: "workflow",
          type: "thread.run_settled",
          runId: RunId.make("step"),
          outcome: "completed",
        },
        { environmentId: "env-main", threadTitle: "工作流中的步骤" },
      ),
    ).toBeNull();
    expect(
      mapMilestoneToBarkNotification(
        {
          ...base,
          isSubagentChild: true,
          type: "thread.needs_input",
          requestId: RuntimeRequestId.make("child-input"),
          kind: "user_input",
        },
        { environmentId: "env-main", threadTitle: "子任务" },
      )?.title,
    ).toBe("等待你的回复");
  });

  it.effect(
    "dispatches Bark push notifications when enabled and ignores events when disabled",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        let resolveDelivered: (body: Record<string, unknown>) => void = () => {};
        const deliveredPromise = new Promise<Record<string, unknown>>((resolve) => {
          resolveDelivered = resolve;
        });
        const sentPayloads: Array<Record<string, unknown>> = [];

        const fetchMock: typeof fetch = vi.fn(async (_input, init) => {
          const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          sentPayloads.push(parsed);
          resolveDelivered(parsed);
          return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
        });

        const envId = EnvironmentId.make("env-live");
        const threadId = ThreadId.make("thread-live");

        const baseDeps = Layer.mergeAll(
          MilestoneHub.layer,
          layerWithOptions({ stateDir, fetchImpl: fetchMock }),
          Layer.mock(ServerEnvironment.ServerEnvironment)({
            getEnvironmentId: Effect.succeed(envId),
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThread: () => Effect.succeed({ id: threadId, title: "打通 Bark 锁屏推送" } as never),
          }),
        );
        const testLayer = layerMilestoneDispatcher.pipe(Layer.provideMerge(baseDeps));

        yield* Effect.gen(function* () {
          const bark = yield* BarkPushService;
          const hub = yield* MilestoneHub.MilestoneHub;

          // While disabled, publishing milestones must not trigger fetch.
          yield* bark.saveConfig({
            enabled: false,
            serverUrl: "https://api.day.app/DispatcherKey",
          });
          yield* hub.publish({
            id: MilestoneId.make("m-disabled"),
            occurredAt: "2026-11-29T04:01:00.000Z",
            projectId: null,
            threadId,
            parentThreadId: null,
            actor: { type: "agent" },
            isSubagentChild: false,
            type: "thread.run_settled",
            runId: RunId.make("run-disabled"),
            outcome: "completed",
          });

          // Enable Bark push, publish subagent event (ignored) then approval event (delivered).
          yield* bark.saveConfig({
            enabled: true,
            serverUrl: "https://api.day.app/DispatcherKey",
          });

          yield* hub.publish({
            id: MilestoneId.make("m-subagent"),
            occurredAt: "2026-11-29T04:01:01.000Z",
            projectId: null,
            threadId,
            parentThreadId: null,
            actor: { type: "agent" },
            isSubagentChild: true,
            type: "thread.run_settled",
            runId: RunId.make("run-sub"),
            outcome: "completed",
          });

          yield* hub.publish({
            id: MilestoneId.make("m-approval"),
            occurredAt: "2026-11-29T04:01:02.000Z",
            projectId: null,
            threadId,
            parentThreadId: null,
            actor: { type: "agent" },
            isSubagentChild: true,
            type: "thread.needs_input",
            requestId: RuntimeRequestId.make("req-live"),
            kind: "approval",
          });

          const delivered = yield* Effect.promise(() => deliveredPromise);
          expect(delivered).toEqual({
            title: "需要你的审批",
            body: "打通 Bark 锁屏推送",
            group: "微光",
            url: "glimmer://thread/env-live/thread-live",
            isArchive: 1,
          });
          expect(sentPayloads.length).toBe(1);
        }).pipe(Effect.provide(testLayer));
      }),
  );

  it.effect(
    "dispatches milestones concurrently without head-of-line blocking, bounds concurrency, enforces timeout, and survives defects",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const envId = EnvironmentId.make("env-conc");

        const slowThread = ThreadId.make("thread-slow");
        const timeoutThread = ThreadId.make("thread-timeout");
        const crashThread = ThreadId.make("thread-crash");
        const fastThreads = [1, 2, 3, 4].map((index) => ThreadId.make(`thread-fast-${index}`));
        const gateThreads = [1, 2, 3, 4, 5, 6].map((index) =>
          ThreadId.make(`thread-gate-${index}`),
        );
        const afterCrashThread = ThreadId.make("thread-after-crash");

        let resolveSlowStarted: () => void = () => {};
        const slowStarted = new Promise<void>((resolve) => {
          resolveSlowStarted = resolve;
        });
        let releaseSlow: () => void = () => {};
        const slowGate = new Promise<void>((resolve) => {
          releaseSlow = resolve;
        });
        let slowFinished = false;

        const fastCompleted = new Set<string>();
        let resolveAllFastDone: () => void = () => {};
        const allFastDone = new Promise<void>((resolve) => {
          resolveAllFastDone = resolve;
        });

        let timeoutAttempts = 0;
        let resolveTimeoutExhausted: () => void = () => {};
        const timeoutExhausted = new Promise<void>((resolve) => {
          resolveTimeoutExhausted = resolve;
        });

        let gateInFlight = 0;
        let maxGateInFlight = 0;
        let gateStartedCount = 0;
        let gateCompletedCount = 0;
        let releaseAllGates = false;
        const gateReleases: Array<() => void> = [];
        let resolveFourInFlight: () => void = () => {};
        const fourInFlight = new Promise<void>((resolve) => {
          resolveFourInFlight = resolve;
        });
        let resolveFiveStarted: () => void = () => {};
        const fiveStarted = new Promise<void>((resolve) => {
          resolveFiveStarted = resolve;
        });
        let resolveAllGatesDone: () => void = () => {};
        const allGatesDone = new Promise<void>((resolve) => {
          resolveAllGatesDone = resolve;
        });

        let resolveAfterCrash: () => void = () => {};
        const afterCrashDone = new Promise<void>((resolve) => {
          resolveAfterCrash = resolve;
        });

        const fetchMock: typeof fetch = vi.fn(async (_input, init) => {
          const parsed = JSON.parse(String(init?.body ?? "{}")) as { readonly body?: string };
          const label = parsed.body ?? "";

          if (label === "slow") {
            resolveSlowStarted();
            await slowGate;
            slowFinished = true;
            return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
          }

          if (label === "timeout") {
            timeoutAttempts += 1;
            return await new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => {
                if (timeoutAttempts >= 2) {
                  resolveTimeoutExhausted();
                }
                reject(
                  new DOMException("The operation was aborted due to timeout", "TimeoutError"),
                );
              });
            });
          }

          if (label.startsWith("fast-")) {
            fastCompleted.add(label);
            if (fastCompleted.size === fastThreads.length) {
              resolveAllFastDone();
            }
            return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
          }

          if (label.startsWith("gate-")) {
            gateInFlight += 1;
            gateStartedCount += 1;
            maxGateInFlight = Math.max(maxGateInFlight, gateInFlight);
            if (gateStartedCount === 4) {
              resolveFourInFlight();
            }
            if (gateStartedCount === 5) {
              resolveFiveStarted();
            }
            if (!releaseAllGates) {
              await new Promise<void>((resolve) => {
                gateReleases.push(resolve);
              });
            }
            gateInFlight -= 1;
            gateCompletedCount += 1;
            if (gateCompletedCount === gateThreads.length) {
              resolveAllGatesDone();
            }
            return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
          }

          if (label === "after-crash") {
            resolveAfterCrash();
          }
          return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
        });

        const titleByThread = new Map<string, string>([
          [slowThread, "slow"],
          [timeoutThread, "timeout"],
          [afterCrashThread, "after-crash"],
          ...fastThreads.map((id, index) => [id, `fast-${index + 1}`] as const),
          ...gateThreads.map((id, index) => [id, `gate-${index + 1}`] as const),
        ]);

        const baseDeps = Layer.mergeAll(
          MilestoneHub.layer,
          layerWithOptions({ stateDir, fetchImpl: fetchMock, timeoutMs: 60 }),
          Layer.mock(ServerEnvironment.ServerEnvironment)({
            getEnvironmentId: Effect.succeed(envId),
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThread: (threadId) => {
              if (threadId === crashThread) {
                return Effect.die(new Error("simulated projection defect"));
              }
              return Effect.succeed({
                id: threadId,
                title: titleByThread.get(threadId) ?? threadId,
              } as never);
            },
          }),
        );
        const testLayer = layerMilestoneDispatcher.pipe(Layer.provideMerge(baseDeps));

        const publishCompleted = (
          hub: MilestoneHub.MilestoneHub["Service"],
          id: string,
          threadId: ThreadId,
        ) =>
          hub.publish({
            id: MilestoneId.make(id),
            occurredAt: "2026-11-30T04:00:00.000Z",
            projectId: null,
            threadId,
            parentThreadId: null,
            actor: { type: "agent" },
            isSubagentChild: false,
            type: "thread.run_settled",
            runId: RunId.make(`run-${id}`),
            outcome: "completed",
          });

        yield* Effect.gen(function* () {
          const bark = yield* BarkPushService;
          const hub = yield* MilestoneHub.MilestoneHub;
          yield* bark.saveConfig({
            enabled: true,
            serverUrl: "https://api.day.app/ConcurrentKey1",
            notificationEvents: LEGACY_NOTIFICATION_EVENTS,
          });

          // 1) A stalled request must not block subsequent pushes (even > concurrency slots).
          yield* publishCompleted(hub, "m-slow", slowThread);
          yield* Effect.promise(() => slowStarted);
          for (const [index, threadId] of fastThreads.entries()) {
            yield* publishCompleted(hub, `m-fast-${index + 1}`, threadId);
          }
          yield* Effect.promise(() => allFastDone);
          expect(slowFinished).toBe(false);
          releaseSlow();

          // 2) Hung requests time out cleanly via AbortSignal.timeout and free their slots.
          yield* publishCompleted(hub, "m-timeout", timeoutThread);
          yield* Effect.promise(() => timeoutExhausted);
          expect(timeoutAttempts).toBe(2);

          // 3) Bounded concurrency ceiling stays at 4 across 6 simultaneous notifications.
          for (const [index, threadId] of gateThreads.entries()) {
            yield* publishCompleted(hub, `m-gate-${index + 1}`, threadId);
          }
          yield* Effect.promise(() => fourInFlight);
          expect(maxGateInFlight).toBe(4);
          gateReleases.shift()?.();
          yield* Effect.promise(() => fiveStarted);
          expect(maxGateInFlight).toBe(4);
          releaseAllGates = true;
          while (gateReleases.length > 0) {
            gateReleases.shift()?.();
          }
          yield* Effect.promise(() => allGatesDone);
          expect(maxGateInFlight).toBe(4);

          // 4) A defect in one event handler is isolated and does not terminate the stream.
          yield* publishCompleted(hub, "m-crash", crashThread);
          yield* publishCompleted(hub, "m-after-crash", afterCrashThread);
          yield* Effect.promise(() => afterCrashDone);
        }).pipe(Effect.provide(testLayer));
      }),
  );
});

describe("Bark Push HTTP routes authentication & validation", () => {
  it.effect(
    "enforces read/operate scopes, validates inputs, and sets cache-control: no-store",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const fetchMock: typeof fetch = vi.fn(
          async () =>
            new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 }),
        );
        const sharedService = yield* makeBarkPushServiceForDir(stateDir, { fetchImpl: fetchMock });

        const buildHandler = (credential: "operate" | "read" | "none") => {
          const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateHttpRequest: () =>
              credential === "none"
                ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
                : Effect.succeed({
                    sessionId: AuthSessionId.make("bark-push-test"),
                    subject: "test",
                    method: "browser-session-cookie",
                    scopes:
                      credential === "operate"
                        ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                        : [AuthOrchestrationReadScope],
                  } as EnvironmentAuth.AuthenticatedSession),
          });
          const services = Layer.mergeAll(
            Layer.succeed(BarkPushService, sharedService),
            authLayer,
            NodeServices.layer,
            NodeHttpPlatform.layer,
          );
          return HttpRouter.toWebHandler(
            makeBarkPushRoutes().pipe(HttpRouter.provideRequest(services)),
            { disableLogger: true },
          );
        };

        const unauth = buildHandler("none");
        const readOnly = buildHandler("read");
        const operator = buildHandler("operate");
        yield* Effect.addFinalizer(() =>
          Effect.promise(async () => {
            await unauth.dispose();
            await readOnly.dispose();
            await operator.dispose();
          }),
        );

        // Unauthenticated requests -> 401 + no-store
        const rUnauthGet = yield* Effect.promise(() =>
          unauth.handler(new Request("http://127.0.0.1/api/custom/bark-push/config")),
        );
        expect(rUnauthGet.status).toBe(401);
        expect(rUnauthGet.headers.get("cache-control")).toBe("no-store");

        const rUnauthPost = yield* Effect.promise(() =>
          unauth.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/config", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ enabled: true, serverUrl: "https://api.day.app/MyKey12345" }),
            }),
          ),
        );
        expect(rUnauthPost.status).toBe(401);
        expect(rUnauthPost.headers.get("cache-control")).toBe("no-store");

        const rUnauthTest = yield* Effect.promise(() =>
          unauth.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/test", { method: "POST" }),
          ),
        );
        expect(rUnauthTest.status).toBe(401);
        expect(rUnauthTest.headers.get("cache-control")).toBe("no-store");

        // Read-only scope can GET config, but gets 403 on POST config & POST test
        const rReadConfig = yield* Effect.promise(() =>
          readOnly.handler(new Request("http://127.0.0.1/api/custom/bark-push/config")),
        );
        expect(rReadConfig.status).toBe(200);
        expect(rReadConfig.headers.get("cache-control")).toBe("no-store");
        const initialCfg = (yield* Effect.promise(() => rReadConfig.json())) as Record<
          string,
          unknown
        >;
        expect(initialCfg.ok).toBe(true);
        expect(initialCfg.enabled).toBe(false);
        expect(initialCfg.configured).toBe(false);

        const rReadSave = yield* Effect.promise(() =>
          readOnly.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/config", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ enabled: true, serverUrl: "https://api.day.app/MyKey12345" }),
            }),
          ),
        );
        expect(rReadSave.status).toBe(403);
        expect(rReadSave.headers.get("cache-control")).toBe("no-store");

        const rReadTest = yield* Effect.promise(() =>
          readOnly.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/test", { method: "POST" }),
          ),
        );
        expect(rReadTest.status).toBe(403);
        expect(rReadTest.headers.get("cache-control")).toBe("no-store");

        // Operate scope: invalid payload & SSRF URL -> 400
        const rBadJson = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/config", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ enabled: "yes", serverUrl: 123 }),
            }),
          ),
        );
        expect(rBadJson.status).toBe(400);
        expect(rBadJson.headers.get("cache-control")).toBe("no-store");

        const rSsrf = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/config", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                enabled: true,
                serverUrl: "http://169.254.169.254/latest/meta-data",
              }),
            }),
          ),
        );
        expect(rSsrf.status).toBe(400);
        expect(rSsrf.headers.get("cache-control")).toBe("no-store");
        const ssrfBody = (yield* Effect.promise(() => rSsrf.json())) as Record<string, unknown>;
        expect(ssrfBody.ok).toBe(false);
        expect(ssrfBody.errorCode).toBe("invalid_bark_config");

        // Operate scope: valid save -> 200 + normalized URL + maskedUrl
        const rSave = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/config", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                enabled: true,
                serverUrl: "https://api.day.app/RouteKey12345/",
              }),
            }),
          ),
        );
        expect(rSave.status).toBe(200);
        expect(rSave.headers.get("cache-control")).toBe("no-store");
        const savedBody = (yield* Effect.promise(() => rSave.json())) as Record<string, unknown>;
        expect(savedBody.ok).toBe(true);
        expect(savedBody.enabled).toBe(true);
        expect(savedBody.configured).toBe(true);
        expect(savedBody.serverUrl).toBe("https://api.day.app/RouteKey12345");
        expect(savedBody.maskedUrl).toBe("https://api.day.app/Ro***45");

        // GET config reflects saved state
        const rAfterGet = yield* Effect.promise(() =>
          readOnly.handler(new Request("http://127.0.0.1/api/custom/bark-push/config")),
        );
        expect(rAfterGet.status).toBe(200);
        const afterCfg = (yield* Effect.promise(() => rAfterGet.json())) as Record<string, unknown>;
        expect(afterCfg.enabled).toBe(true);
        expect(afterCfg.serverUrl).toBe("https://api.day.app/RouteKey12345");
        expect(afterCfg.maskedUrl).toBe("https://api.day.app/Ro***45");

        // POST test -> 200 + ok: true
        const rTest = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/test", { method: "POST" }),
          ),
        );
        expect(rTest.status).toBe(200);
        expect(rTest.headers.get("cache-control")).toBe("no-store");
        const testBody = (yield* Effect.promise(() => rTest.json())) as Record<string, unknown>;
        expect(testBody.ok).toBe(true);
        expect(testBody.statusCode).toBe(200);

        // Multi-target config (iPhone + iPad) via HTTP route + recentDeliveries cap
        const rMultiSave = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/config", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                enabled: true,
                targets: [
                  { id: "iphone", label: "iPhone", serverUrl: "https://api.day.app/IphoneKey123/" },
                  { id: "ipad", label: "iPad", serverUrl: "https://api.day.app/IpadKey456/" },
                ],
              }),
            }),
          ),
        );
        expect(rMultiSave.status).toBe(200);
        const multiSaved = (yield* Effect.promise(() => rMultiSave.json())) as {
          readonly ok: boolean;
          readonly serverUrl: string;
          readonly targets: ReadonlyArray<{
            readonly id: string;
            readonly label: string;
            readonly maskedUrl: string;
          }>;
          readonly recentDeliveries: ReadonlyArray<unknown>;
        };
        expect(multiSaved.ok).toBe(true);
        expect(multiSaved.serverUrl).toBe("https://api.day.app/IphoneKey123");
        expect(multiSaved.targets).toHaveLength(2);
        expect(multiSaved.targets[1]?.maskedUrl).toBe("https://api.day.app/Ip***56");
        expect(multiSaved.recentDeliveries.length).toBeGreaterThanOrEqual(1);

        const rMultiTest = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/bark-push/test", { method: "POST" }),
          ),
        );
        expect(rMultiTest.status).toBe(200);
        const multiTestBody = (yield* Effect.promise(() => rMultiTest.json())) as {
          readonly ok: boolean;
          readonly deliveries?: ReadonlyArray<{ readonly targetId: string; readonly ok: boolean }>;
        };
        expect(multiTestBody.ok).toBe(true);
        expect(multiTestBody.deliveries?.map((entry) => entry.targetId)).toEqual([
          "iphone",
          "ipad",
        ]);
      }),
  );

  it.effect(
    "supports multi-target delivery (partial failures, secret isolation, reload) and caps in-memory recentDeliveries at 20 entries",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const hitUrls: string[] = [];
        const fetchMock: typeof fetch = vi.fn(async (input) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          hitUrls.push(url);
          if (url.includes("IpadFailKey")) {
            return new Response(JSON.stringify({ code: 400, message: "bad device token" }), {
              status: 400,
            });
          }
          return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
        });

        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;

          // Reject duplicate target URLs.
          const dupErr = yield* service
            .saveConfig({
              enabled: true,
              targets: [
                { id: "a", label: "iPhone", serverUrl: "https://api.day.app/SameKey123" },
                { id: "b", label: "iPad", serverUrl: "https://api.day.app/SameKey123/" },
              ],
            })
            .pipe(Effect.flip);
          expect(dupErr).toBeInstanceOf(BarkPushValidationError);

          // Save 3 targets: iPhone (enabled), iPad (enabled, fails), Backup (disabled).
          const saved = yield* service.saveConfig({
            enabled: true,
            targets: [
              {
                id: "iphone",
                label: "iPhone",
                serverUrl: "https://api.day.app/IphoneOkKey1",
                enabled: true,
              },
              {
                id: "ipad",
                label: "iPad",
                serverUrl: "https://api.day.app/IpadFailKey2",
                enabled: true,
              },
              {
                id: "mac",
                label: "备用机",
                serverUrl: "https://api.day.app/DisabledKey3",
                enabled: false,
              },
            ],
          });
          expect(saved.targets).toHaveLength(3);
          expect(saved.serverUrl).toBe("https://api.day.app/IphoneOkKey1");

          // Plain bark-push.json must never contain device keys.
          const rawConfig = yield* Effect.promise(() =>
            NodeFSP.readFile(NodePath.join(stateDir, "bark-push.json"), "utf8"),
          );
          expect(rawConfig).not.toContain("IphoneOkKey1");
          expect(rawConfig).not.toContain("IpadFailKey2");
          expect(rawConfig).not.toContain("DisabledKey3");

          // Send delivers to the 2 enabled targets only; succeeds partially and logs both targets.
          const delivery = yield* service.send({
            title: "多设备测试",
            body: "同时推送到 iPhone 和 iPad",
            url: "glimmer://",
          });
          expect(delivery.ok).toBe(true);
          expect(delivery.statusCode).toBe(200);
          expect(delivery.error).toContain("iPad");
          expect(delivery.deliveries).toHaveLength(2);
          expect(hitUrls).toEqual([
            "https://api.day.app/IphoneOkKey1",
            "https://api.day.app/IpadFailKey2",
          ]);

          // Send 12 more notifications (24 more delivery entries) -> ring buffer caps strictly at 20 newest entries.
          for (let index = 1; index <= 12; index += 1) {
            yield* service.send({
              title: `通知 #${index}`,
              body: "body",
              url: "glimmer://",
            });
          }
          const logs = yield* service.getRecentDeliveries;
          expect(logs).toHaveLength(20);
          expect(logs[0]?.title).toBe("通知 #12");
          expect(JSON.stringify(logs)).not.toContain("IphoneOkKey1");
          expect(JSON.stringify(logs)).not.toContain("IpadFailKey2");
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: fetchMock })));

        // Reloading service restores all 3 targets from metadata + ServerSecretStore.
        yield* Effect.gen(function* () {
          const service = yield* BarkPushService;
          const reloaded = yield* service.getConfig;
          expect(reloaded.enabled).toBe(true);
          expect(
            reloaded.targets.map((target) => [target.id, target.label, target.enabled]),
          ).toEqual([
            ["iphone", "iPhone", true],
            ["ipad", "iPad", true],
            ["mac", "备用机", false],
          ]);
          expect(reloaded.targets[0]?.serverUrl).toBe("https://api.day.app/IphoneOkKey1");
          expect(reloaded.recentDeliveries).toEqual([]);
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: fetchMock })));
      }),
  );
});
