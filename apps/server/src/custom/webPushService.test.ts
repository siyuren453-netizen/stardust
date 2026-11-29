// @effect-diagnostics nodeBuiltinImport:off - RFC 8291/8292 Web Push crypto tests require Node crypto and temporary state directories.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  EnvironmentId,
  MilestoneId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type MilestoneEvent,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { afterEach, describe, vi } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { makeWebPushRoutes } from "./webPushRoute.ts";
import {
  buildVapidAuthorizationHeader,
  encryptWebPushPayload,
  fromBase64Url,
  generateVapidKeyPair,
  layerMilestoneDispatcher,
  layerWithOptions,
  makeWebPushServiceForDir,
  mapMilestoneToWebPushNotification,
  toBase64Url,
  validateWebPushSubscriptionInput,
  webPushNotificationTag,
  WebPushService,
} from "./webPushService.ts";

/**
 * Independent RFC 8291 + RFC 8188 aes128gcm decryptor used to verify end-to-end interoperability.
 */
function decryptWebPushAes128Gcm(input: {
  readonly ciphertextBody: Uint8Array;
  readonly receiverPrivateKeyRaw: Uint8Array;
  readonly receiverPublicKeyRaw: Uint8Array;
  readonly authSecret: Uint8Array;
}): string {
  const buf = Buffer.from(input.ciphertextBody);
  const salt = buf.subarray(0, 16);
  const rs = buf.readUInt32BE(16);
  const idlen = buf.readUInt8(20);
  expect(rs).toBe(4096);
  expect(idlen).toBe(65);
  const senderPublicKey = buf.subarray(21, 21 + idlen);
  expect(senderPublicKey[0]).toBe(0x04);
  const encryptedAndTag = buf.subarray(21 + idlen);
  const ciphertext = encryptedAndTag.subarray(0, encryptedAndTag.length - 16);
  const authTag = encryptedAndTag.subarray(encryptedAndTag.length - 16);

  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(input.receiverPrivateKeyRaw));
  const ecdhSecret = ecdh.computeSecret(senderPublicKey);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    Buffer.from(input.receiverPublicKeyRaw),
    senderPublicKey,
  ]);
  const ikm = Buffer.from(NodeCrypto.hkdfSync("sha256", ecdhSecret, input.authSecret, keyInfo, 32));
  const cek = Buffer.from(
    NodeCrypto.hkdfSync(
      "sha256",
      ikm,
      salt,
      Buffer.from("Content-Encoding: aes128gcm\0", "utf8"),
      16,
    ),
  );
  const nonce = Buffer.from(
    NodeCrypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12),
  );

  const decipher = NodeCrypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(authTag);
  const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0x00) {
    end -= 1;
  }
  expect(padded[end]).toBe(0x02);
  return padded.subarray(0, end).toString("utf8");
}

function makeTestSubscriberKeys() {
  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = NodeCrypto.randomBytes(16);
  return {
    privateKeyRaw: ecdh.getPrivateKey(),
    publicKeyRaw: ecdh.getPublicKey(),
    authRaw: auth,
    keys: {
      p256dh: toBase64Url(ecdh.getPublicKey()),
      auth: toBase64Url(auth),
    },
  };
}

const tempDirs: string[] = [];

async function makeTempStateDir(): Promise<string> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "stardust-web-push-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

describe("RFC 8291 aes128gcm encryption & RFC 8292 VAPID ES256 signing", () => {
  it("encrypts and decrypts UTF-8 Web Push JSON payloads with valid aes128gcm framing", () => {
    const subscriber = makeTestSubscriberKeys();
    const original = JSON.stringify({
      title: "任务已完成",
      body: "修复手机端 PWA 推送通知",
      url: "/env-1/thread-42",
      tag: "abcdef0123456789",
    });

    const encrypted = encryptWebPushPayload(original, subscriber.keys);
    expect(encrypted.byteLength).toBeGreaterThan(86 + 16);

    const decrypted = decryptWebPushAes128Gcm({
      ciphertextBody: encrypted,
      receiverPrivateKeyRaw: subscriber.privateKeyRaw,
      receiverPublicKeyRaw: subscriber.publicKeyRaw,
      authSecret: subscriber.authRaw,
    });
    expect(decrypted).toBe(original);
  });

  it("matches the RFC 8291 Appendix A normative test vector byte-for-byte", () => {
    // Values directly from RFC 8291 Appendix A.
    const uaPublic = fromBase64Url(
      "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    )!;
    const asPrivate = fromBase64Url("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")!;
    const authSecret = fromBase64Url("BTBZMqHH6r4Tts7J_aSIgg")!;
    const salt = fromBase64Url("DGv6ra1nlYgDCS1FRnbzlw")!;
    const expectedBody = fromBase64Url(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    )!;

    const encrypted = encryptWebPushPayload(
      "When I grow up, I want to be a watermelon",
      { p256dh: toBase64Url(uaPublic), auth: toBase64Url(authSecret) },
      { salt, senderPrivateKeyRaw: asPrivate, recordSize: 4096 },
    );

    expect(Buffer.from(encrypted).equals(expectedBody)).toBe(true);
  });

  it("signs RFC 8292 VAPID ES256 headers verifiable with the uncompressed P-256 public key", () => {
    const vapid = generateVapidKeyPair("2026-11-28T00:00:00.000Z");
    const rawPub = fromBase64Url(vapid.publicKey)!;
    expect(rawPub.length).toBe(65);
    expect(rawPub[0]).toBe(0x04);

    const header = buildVapidAuthorizationHeader({
      endpoint: "https://web.push.apple.com/QBbExampleEndpoint123",
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
      nowSeconds: 1_700_000_000,
    });

    expect(header.startsWith("vapid t=")).toBe(true);
    const match =
      /^vapid t=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+), k=([A-Za-z0-9_-]+)$/u.exec(
        header,
      );
    expect(match).not.toBeNull();
    const jwt = match![1]!;
    const kParam = match![2]!;
    expect(kParam).toBe(vapid.publicKey);

    const [encodedHeader, encodedPayload, encodedSig] = jwt.split(".");
    const parsedHeader = JSON.parse(fromBase64Url(encodedHeader!)!.toString("utf8")) as Record<
      string,
      unknown
    >;
    const parsedPayload = JSON.parse(fromBase64Url(encodedPayload!)!.toString("utf8")) as Record<
      string,
      unknown
    >;
    expect(parsedHeader).toEqual({ typ: "JWT", alg: "ES256" });
    expect(parsedPayload.aud).toBe("https://web.push.apple.com");
    expect(parsedPayload.sub).toBe("mailto:notifications@glimmer.app");
    expect(String(parsedPayload.sub)).not.toContain("@localhost");
    expect(Number(parsedPayload.exp) - 1_700_000_000).toBeLessThanOrEqual(12 * 60 * 60);

    const signature = fromBase64Url(encodedSig!)!;
    expect(signature.length).toBe(64);
    const publicKeyObj = NodeCrypto.createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: toBase64Url(rawPub.subarray(1, 33)),
        y: toBase64Url(rawPub.subarray(33, 65)),
      },
      format: "jwk",
    });
    const verified = NodeCrypto.verify(
      "sha256",
      Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8"),
      { key: publicKeyObj, dsaEncoding: "ieee-p1363" },
      signature,
    );
    expect(verified).toBe(true);
  });

  it("validates HTTPS endpoints and P-256 / auth key material strictly", () => {
    const validSub = makeTestSubscriberKeys();
    expect(
      validateWebPushSubscriptionInput({
        endpoint: "https://web.push.apple.com/abc",
        keys: validSub.keys,
      }).ok,
    ).toBe(true);

    expect(
      validateWebPushSubscriptionInput({
        endpoint: "http://web.push.apple.com/abc",
        keys: validSub.keys,
      }).ok,
    ).toBe(false);

    expect(
      validateWebPushSubscriptionInput({
        endpoint: "https://web.push.apple.com/abc",
        keys: { p256dh: "not-a-valid-key", auth: validSub.keys.auth },
      }).ok,
    ).toBe(false);

    expect(
      validateWebPushSubscriptionInput({
        endpoint: "https://web.push.apple.com/abc",
        keys: { p256dh: validSub.keys.p256dh, auth: "" },
      }).ok,
    ).toBe(false);
  });
});

describe("WebPushService persistence, delivery, 404/410 pruning & routes", () => {
  it.effect(
    "persists VAPID keys and deduplicated subscriptions across restarts and prunes 410 endpoints",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const sub1 = makeTestSubscriberKeys();
        const sub2 = makeTestSubscriberKeys();
        const sentBodies: Array<{
          readonly url: string;
          readonly headers: Record<string, string>;
          readonly body: Uint8Array;
        }> = [];

        const fetchMock: typeof fetch = vi.fn(async (input, init) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          const headers = (init?.headers ?? {}) as Record<string, string>;
          const body = init?.body instanceof Uint8Array ? init.body : new Uint8Array();
          sentBodies.push({ url, headers, body });
          if (url.includes("gone")) {
            return new Response("Subscription expired", { status: 410 });
          }
          return new Response("", { status: 201 });
        });

        const firstPublicKey = yield* Effect.gen(function* () {
          const service = yield* WebPushService;
          const cfg1 = yield* service.getConfig;
          expect(cfg1.supported).toBe(true);
          expect(cfg1.subscriptionCount).toBe(0);
          expect(fromBase64Url(cfg1.vapidPublicKey)?.length).toBe(65);

          yield* service.subscribe({
            endpoint: "https://web.push.apple.com/device-ok",
            keys: sub1.keys,
          });
          // Duplicate endpoint updates in place rather than duplicating.
          const updated = yield* service.subscribe({
            endpoint: "https://web.push.apple.com/device-ok",
            keys: sub1.keys,
          });
          expect(updated.subscriptionCount).toBe(1);

          yield* service.subscribe({
            endpoint: "https://web.push.apple.com/device-gone",
            keys: sub2.keys,
          });
          expect((yield* service.getConfig).subscriptionCount).toBe(2);
          return cfg1.vapidPublicKey;
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: fetchMock })));

        // Second instance reloads persisted VAPID key and both subscriptions from disk.
        yield* Effect.gen(function* () {
          const service = yield* WebPushService;
          const cfg2 = yield* service.getConfig;
          expect(cfg2.vapidPublicKey).toBe(firstPublicKey);
          expect(cfg2.subscriptionCount).toBe(2);

          const result = yield* service.sendTest();
          expect(result.ok).toBe(true);
          expect(result.attempted).toBe(2);
          expect(result.delivered).toBe(1);
          expect(result.removed).toBe(1);

          // Expired 410 subscription was automatically pruned.
          const after = yield* service.getConfig;
          expect(after.subscriptionCount).toBe(1);
        }).pipe(Effect.provide(layerWithOptions({ stateDir, fetchImpl: fetchMock })));

        const okRequest = sentBodies.find((entry) => entry.url.endsWith("/device-ok"));
        expect(okRequest).toBeDefined();
        expect(okRequest!.headers["Content-Encoding"]).toBe("aes128gcm");
        expect(okRequest!.headers["Content-Type"]).toBe("application/octet-stream");
        expect(okRequest!.headers.TTL).toBe("300");
        expect(okRequest!.headers.Urgency).toBe("high");
        expect(okRequest!.headers.Authorization?.startsWith("vapid t=")).toBe(true);

        const decryptedJson = JSON.parse(
          decryptWebPushAes128Gcm({
            ciphertextBody: okRequest!.body,
            receiverPrivateKeyRaw: sub1.privateKeyRaw,
            receiverPublicKeyRaw: sub1.publicKeyRaw,
            authSecret: sub1.authRaw,
          }),
        ) as Record<string, unknown>;
        expect(decryptedJson.title).toBe("微光测试通知");
        expect(decryptedJson.url).toBe("/");
      }),
  );

  it.effect(
    "enforces authentication scopes and handles config/subscribe/test/unsubscribe HTTP routes",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const sub = makeTestSubscriberKeys();
        const fetchMock: typeof fetch = vi.fn(async () => new Response("", { status: 201 }));
        const sharedService = yield* makeWebPushServiceForDir(stateDir, { fetchImpl: fetchMock });

        const buildHandler = (credential: "operate" | "read" | "none") => {
          const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateHttpRequest: () =>
              credential === "none"
                ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
                : Effect.succeed({
                    sessionId: AuthSessionId.make("web-push-test"),
                    subject: "test",
                    method: "browser-session-cookie",
                    scopes:
                      credential === "operate"
                        ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                        : [AuthOrchestrationReadScope],
                  } as EnvironmentAuth.AuthenticatedSession),
          });
          const services = Layer.mergeAll(
            Layer.succeed(WebPushService, sharedService),
            authLayer,
            NodeServices.layer,
            NodeHttpPlatform.layer,
          );
          return HttpRouter.toWebHandler(
            makeWebPushRoutes().pipe(HttpRouter.provideRequest(services)),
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

        const r401 = yield* Effect.promise(() =>
          unauth.handler(new Request("http://127.0.0.1/api/custom/web-push/config")),
        );
        expect(r401.status).toBe(401);

        const rReadConfig = yield* Effect.promise(() =>
          readOnly.handler(new Request("http://127.0.0.1/api/custom/web-push/config")),
        );
        expect(rReadConfig.status).toBe(200);
        const cfg = (yield* Effect.promise(() => rReadConfig.json())) as Record<string, unknown>;
        expect(cfg.ok).toBe(true);
        expect(cfg.supported).toBe(true);
        expect(typeof cfg.vapidPublicKey).toBe("string");
        expect(cfg.privateJwk).toBeUndefined();

        const r403 = yield* Effect.promise(() =>
          readOnly.handler(
            new Request("http://127.0.0.1/api/custom/web-push/subscribe", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                endpoint: "https://web.push.apple.com/read-only",
                keys: sub.keys,
              }),
            }),
          ),
        );
        expect(r403.status).toBe(403);

        const rSub = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/web-push/subscribe", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                endpoint: "https://web.push.apple.com/op-device",
                keys: sub.keys,
              }),
            }),
          ),
        );
        expect(rSub.status).toBe(200);
        expect(
          ((yield* Effect.promise(() => rSub.json())) as Record<string, unknown>).subscriptionCount,
        ).toBe(1);

        const rTest = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/web-push/test", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ endpoint: "https://web.push.apple.com/op-device" }),
            }),
          ),
        );
        expect(rTest.status).toBe(200);
        const testBody = (yield* Effect.promise(() => rTest.json())) as Record<string, unknown>;
        expect(testBody.ok).toBe(true);
        expect(testBody.delivered).toBe(1);

        const rUnsub = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/web-push/unsubscribe", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ endpoint: "https://web.push.apple.com/op-device" }),
            }),
          ),
        );
        expect(rUnsub.status).toBe(200);
        expect(
          ((yield* Effect.promise(() => rUnsub.json())) as Record<string, unknown>)
            .subscriptionCount,
        ).toBe(0);
      }),
  );
});

describe("MilestoneHub Web Push dispatcher", () => {
  it("maps settled/needs_input milestones and ignores subagent children", () => {
    const base = {
      id: MilestoneId.make("m-1"),
      occurredAt: "2026-11-28T18:00:00.000Z",
      projectId: null,
      threadId: ThreadId.make("thread-99"),
      parentThreadId: null,
      actor: { type: "agent" as const },
      isSubagentChild: false,
    };

    const completed = mapMilestoneToWebPushNotification(
      { ...base, type: "thread.run_settled", runId: RunId.make("r-1"), outcome: "completed" },
      { environmentId: "env-main", threadTitle: "重构登录流程" },
    );
    expect(completed).toEqual({
      title: "任务已完成",
      body: "重构登录流程",
      url: "/env-main/thread-99",
      tag: webPushNotificationTag("env-main", "thread-99"),
    });

    const failed = mapMilestoneToWebPushNotification(
      { ...base, type: "thread.run_settled", runId: RunId.make("r-2"), outcome: "failed" },
      { environmentId: "env-main", threadTitle: "编译失败排查" },
    );
    expect(failed?.title).toBe("任务执行失败");

    const approval = mapMilestoneToWebPushNotification(
      {
        ...base,
        type: "thread.needs_input",
        requestId: RuntimeRequestId.make("req-1"),
        kind: "approval",
      },
      { environmentId: "env-main", threadTitle: "执行迁移脚本" },
    );
    expect(approval?.title).toBe("需要你的审批");

    const userInput = mapMilestoneToWebPushNotification(
      {
        ...base,
        type: "thread.needs_input",
        requestId: RuntimeRequestId.make("req-2"),
        kind: "user_input",
      },
      { environmentId: "env-main", threadTitle: "确认发布方案" },
    );
    expect(userInput?.title).toBe("等待你的回复");

    const subagentEvent = mapMilestoneToWebPushNotification(
      {
        ...base,
        isSubagentChild: true,
        type: "thread.run_settled",
        runId: RunId.make("r-3"),
        outcome: "completed",
      },
      { environmentId: "env-main", threadTitle: "子代理任务" },
    );
    expect(subagentEvent).toBeNull();
  });

  it.effect("dispatches encrypted push notifications when MilestoneHub emits thread events", () =>
    Effect.gen(function* () {
      const stateDir = yield* Effect.promise(() => makeTempStateDir());
      const sub = makeTestSubscriberKeys();
      let resolveDelivered: (body: Uint8Array) => void = () => {};
      const deliveredBodyPromise = new Promise<Uint8Array>((resolve) => {
        resolveDelivered = resolve;
      });

      const fetchMock: typeof fetch = vi.fn(async (_input, init) => {
        const body = init?.body instanceof Uint8Array ? init.body : new Uint8Array();
        resolveDelivered(body);
        return new Response("", { status: 201 });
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
          getThread: () => Effect.succeed({ id: threadId, title: "打通 iOS 后台推送" } as never),
        }),
      );
      const testLayer = layerMilestoneDispatcher.pipe(Layer.provideMerge(baseDeps));

      yield* Effect.gen(function* () {
        const webPush = yield* WebPushService;
        const hub = yield* MilestoneHub.MilestoneHub;
        yield* webPush.subscribe({
          endpoint: "https://web.push.apple.com/live-device",
          keys: sub.keys,
        });

        const subagentMilestone: MilestoneEvent = {
          id: MilestoneId.make("m-subagent"),
          occurredAt: "2026-11-28T18:01:00.000Z",
          projectId: null,
          threadId,
          parentThreadId: null,
          actor: { type: "agent" },
          isSubagentChild: true,
          type: "thread.run_settled",
          runId: RunId.make("run-sub"),
          outcome: "completed",
        };
        yield* hub.publish(subagentMilestone);

        const approvalMilestone: MilestoneEvent = {
          id: MilestoneId.make("m-approval"),
          occurredAt: "2026-11-28T18:01:01.000Z",
          projectId: null,
          threadId,
          parentThreadId: null,
          actor: { type: "agent" },
          isSubagentChild: false,
          type: "thread.needs_input",
          requestId: RuntimeRequestId.make("req-live"),
          kind: "approval",
        };
        yield* hub.publish(approvalMilestone);

        const encrypted = yield* Effect.promise(() => deliveredBodyPromise);
        const decrypted = JSON.parse(
          decryptWebPushAes128Gcm({
            ciphertextBody: encrypted,
            receiverPrivateKeyRaw: sub.privateKeyRaw,
            receiverPublicKeyRaw: sub.publicKeyRaw,
            authSecret: sub.authRaw,
          }),
        ) as Record<string, unknown>;

        expect(decrypted).toEqual({
          title: "需要你的审批",
          body: "打通 iOS 后台推送",
          url: "/env-live/thread-live",
          tag: webPushNotificationTag("env-live", "thread-live"),
        });
      }).pipe(Effect.provide(testLayer));
    }),
  );
});
