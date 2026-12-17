// @effect-diagnostics nodeBuiltinImport:off - RFC 8291/8292 Web Push crypto tests require Node crypto and temporary state directories.
import * as NodeCrypto from "node:crypto";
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
  LEGACY_NOTIFICATION_EVENTS,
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

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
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
  layerWithOptions as serviceLayerWithOptions,
  makeWebPushServiceForDir as makeServiceForDir,
  mapMilestoneToWebPushNotification,
  toBase64Url,
  validateWebPushSubscriptionInput,
  webPushNotificationTag,
  WebPushService,
  WebPushValidationError,
} from "./webPushService.ts";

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
const makeWebPushServiceForDir = (
  stateDir: string,
  options: Parameters<typeof makeServiceForDir>[1],
) => makeServiceForDir(stateDir, options).pipe(Effect.provide(secretLayer(stateDir)));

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

  it("validates HTTPS endpoints, blocks SSRF hosts/IPs, and checks P-256 / auth key material strictly", () => {
    const validSub = makeTestSubscriberKeys();
    for (const allowedEndpoint of [
      "https://web.push.apple.com/abc",
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://1.1.1.1/push/abc",
    ]) {
      expect(
        validateWebPushSubscriptionInput({
          endpoint: allowedEndpoint,
          keys: validSub.keys,
        }).ok,
        `expected valid endpoint: ${allowedEndpoint}`,
      ).toBe(true);
    }

    for (const blockedEndpoint of [
      "http://web.push.apple.com/abc",
      "https://user:pass@web.push.apple.com/abc",
      "https://localhost/abc",
      "https://127.0.0.1/abc",
      "https://127.0.0.2/abc",
      "https://[::1]/abc",
      "https://10.0.0.5/abc",
      "https://172.16.0.5/abc",
      "https://192.168.1.10/abc",
      "https://169.254.169.254/latest/meta-data",
      "https://[fe80::1]/abc",
      "https://[::ffff:127.0.0.1]/abc",
      "https://198.18.0.1/abc",
      "https://metadata.google.internal/abc",
      "https://push.local/abc",
      "https://push.internal/abc",
      "https://foo.localhost/abc",
    ]) {
      expect(
        validateWebPushSubscriptionInput({
          endpoint: blockedEndpoint,
          keys: validSub.keys,
        }).ok,
        `expected blocked endpoint: ${blockedEndpoint}`,
      ).toBe(false);
    }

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
  it.effect("creates VAPID keys only when needed and stores them outside the legacy JSON", () =>
    Effect.gen(function* () {
      const stateDir = yield* Effect.promise(() => makeTempStateDir());
      const legacyFile = NodePath.join(stateDir, "web-push-vapid.json");
      const secretFile = NodePath.join(stateDir, "secrets", "web-push-vapid.bin");
      const service = yield* makeWebPushServiceForDir(stateDir, {});
      expect(yield* Effect.promise(() => NodeFSP.stat(secretFile).catch(() => null))).toBeNull();

      const config = yield* service.getConfig;
      expect(fromBase64Url(config.vapidPublicKey)?.length).toBe(65);
      expect(yield* Effect.promise(() => NodeFSP.stat(secretFile))).toBeDefined();
      expect(yield* Effect.promise(() => NodeFSP.stat(legacyFile).catch(() => null))).toBeNull();

      const existing = generateVapidKeyPair();
      yield* Effect.promise(async () => {
        await NodeFSP.unlink(secretFile);
        await NodeFSP.writeFile(
          legacyFile,
          JSON.stringify({
            publicKey: existing.publicKey,
            privateJwk: existing.privateJwk,
            createdAt: existing.createdAt,
          }),
        );
      });
      const migrated = yield* makeWebPushServiceForDir(stateDir, {});
      expect((yield* migrated.getConfig).vapidPublicKey).toBe(existing.publicKey);
      expect(yield* Effect.promise(() => NodeFSP.stat(legacyFile).catch(() => null))).toBeNull();
    }),
  );

  it.effect("keeps subscriptions unchanged when the subscription file cannot be saved", () =>
    Effect.gen(function* () {
      const stateDir = yield* Effect.promise(() => makeTempStateDir());
      const service = yield* makeWebPushServiceForDir(stateDir, {
        fetchImpl: async () => new Response(null, { status: 410 }),
      });
      const subscription = {
        endpoint: "https://web.push.apple.com/expired",
        keys: makeTestSubscriberKeys().keys,
      };
      yield* service.subscribe(subscription);
      const file = NodePath.join(stateDir, "web-push-subscriptions.json");
      yield* Effect.promise(async () => {
        await NodeFSP.rename(file, file + ".backup");
        await NodeFSP.mkdir(file);
      });
      expect((yield* service.unsubscribe(subscription.endpoint).pipe(Effect.flip))._tag).toBe(
        "WebPushPersistenceError",
      );
      expect((yield* service.sendTest().pipe(Effect.flip))._tag).toBe("WebPushPersistenceError");
      expect(yield* service.listSubscriptions).toMatchObject([subscription]);
    }),
  );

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
          readonly redirect: RequestInit["redirect"];
          readonly body: Uint8Array;
        }> = [];

        const fetchMock: typeof fetch = vi.fn(async (input, init) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          const headers = (init?.headers ?? {}) as Record<string, string>;
          const body = init?.body instanceof Uint8Array ? init.body : new Uint8Array();
          sentBodies.push({ url, headers, redirect: init?.redirect, body });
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

          const filtered = yield* service.sendNotification(
            { title: "Done", body: "Task completed", tag: "done", url: "/" },
            { category: "completion" },
          );
          expect(filtered.attempted).toBe(0);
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
        expect(okRequest!.redirect).toBe("error");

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

  it.effect("evicts the least recently updated browser when subscriptions reach capacity", () =>
    Effect.gen(function* () {
      const stateDir = yield* Effect.promise(() => makeTempStateDir());
      const fetchImpl: typeof fetch = async () => new Response(null, { status: 201 });
      const service = yield* makeWebPushServiceForDir(stateDir, { fetchImpl });
      const keys = makeTestSubscriberKeys().keys;
      const subscribe = (index: number) =>
        service.subscribe({
          endpoint: `https://web.push.apple.com/device-${index}`,
          keys,
        });
      for (let index = 0; index < 64; index++) yield* subscribe(index);
      yield* subscribe(0);
      const result = yield* subscribe(64);
      expect(result.subscriptionCount).toBe(64);
      const reloaded = yield* makeWebPushServiceForDir(stateDir, { fetchImpl });
      const endpoints = (yield* reloaded.listSubscriptions).map((entry) => entry.endpoint);
      expect(endpoints).toContain("https://web.push.apple.com/device-0");
      expect(endpoints).toContain("https://web.push.apple.com/device-64");
      expect(endpoints).not.toContain("https://web.push.apple.com/device-1");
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

        const rSsrf = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/web-push/subscribe", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                endpoint: "https://127.0.0.1/ssrf",
                keys: sub.keys,
              }),
            }),
          ),
        );
        expect(rSsrf.status).toBe(400);
        expect(
          ((yield* Effect.promise(() => rSsrf.json())) as Record<string, unknown>).errorCode,
        ).toBe("invalid_subscription");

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

  it.effect(
    "enforces SSRF/DNS validation (allowing public domains and TUN Fake-IP), blocks redirects, and times out stalled pushes",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const sub = makeTestSubscriberKeys();

        // 1) Subscribe rejects domains resolving to loopback, private, or metadata IPs.
        for (const blockedIp of [
          "127.0.0.1",
          "10.0.0.1",
          "192.168.1.10",
          "169.254.169.254",
          "::1",
          "fd00:ec2::254",
        ]) {
          const family = blockedIp.includes(":") ? 6 : 4;
          const neverFetch = vi.fn(async () => new Response("", { status: 201 }));
          yield* Effect.gen(function* () {
            const service = yield* WebPushService;
            const err = yield* service
              .subscribe({
                endpoint: "https://rebind.example.com/push-sub",
                keys: sub.keys,
              })
              .pipe(Effect.flip);
            expect(err).toBeInstanceOf(WebPushValidationError);
            expect((yield* service.getConfig).subscriptionCount).toBe(0);
          }).pipe(
            Effect.provide(
              layerWithOptions({
                stateDir,
                fetchImpl: neverFetch,
                dnsLookup: async () => [{ address: blockedIp, family }],
              }),
            ),
          );
          expect(neverFetch).not.toHaveBeenCalled();
        }

        // 2) Allows legitimate public domain DNS and Clash/Surge TUN Fake-IP (198.18.0.0/15), and blocks DNS rebinding on send.
        let resolvedIp = "93.184.216.34";
        const receivedRedirects: Array<RequestInit["redirect"]> = [];
        const controlledFetch: typeof fetch = vi.fn(async (_input, init) => {
          receivedRedirects.push(init?.redirect);
          return new Response("", { status: 201 });
        });

        yield* Effect.gen(function* () {
          const service = yield* WebPushService;

          yield* service.subscribe({
            endpoint: "https://web.push.apple.com/public-device",
            keys: sub.keys,
          });
          const publicResult = yield* service.sendTest({
            endpoint: "https://web.push.apple.com/public-device",
          });
          expect(publicResult.ok).toBe(true);
          expect(publicResult.delivered).toBe(1);

          // Clash/Surge TUN Fake-IP (198.18.x.x) passes both subscribe and send.
          resolvedIp = "198.18.0.42";
          yield* service.subscribe({
            endpoint: "https://fcm.googleapis.com/fcm/send/fake-ip-device",
            keys: sub.keys,
          });
          const fakeIpResult = yield* service.sendTest({
            endpoint: "https://fcm.googleapis.com/fcm/send/fake-ip-device",
          });
          expect(fakeIpResult.ok).toBe(true);
          expect(fakeIpResult.delivered).toBe(1);
          expect(receivedRedirects).toEqual(["error", "error"]);

          // DNS rebinding after subscribe is blocked before fetch is called.
          resolvedIp = "169.254.169.254";
          const callsBeforeRebind = vi.mocked(controlledFetch).mock.calls.length;
          const rebindResult = yield* service.sendTest({
            endpoint: "https://fcm.googleapis.com/fcm/send/fake-ip-device",
          });
          expect(rebindResult.ok).toBe(false);
          expect(rebindResult.delivered).toBe(0);
          expect(rebindResult.removed).toBe(0);
          expect(rebindResult.results[0]?.removed).toBe(false);
          expect(rebindResult.results[0]?.statusCode).toBeNull();
          expect(rebindResult.results[0]?.error).toContain("blocked for security");
          expect(vi.mocked(controlledFetch).mock.calls.length).toBe(callsBeforeRebind);
        }).pipe(
          Effect.provide(
            layerWithOptions({
              stateDir,
              fetchImpl: controlledFetch,
              dnsLookup: async () => [{ address: resolvedIp, family: 4 }],
            }),
          ),
        );

        // 3) Tampered disk subscriptions with http:// or loopback targets are dropped on load.
        const tamperedDir = yield* Effect.promise(() => makeTempStateDir());
        yield* Effect.promise(() =>
          NodeFSP.writeFile(
            NodePath.join(tamperedDir, "web-push-subscriptions.json"),
            JSON.stringify({
              version: 1,
              subscriptions: [
                { endpoint: "http://web.push.apple.com/insecure", keys: sub.keys },
                { endpoint: "https://127.0.0.1/loopback", keys: sub.keys },
                { endpoint: "https://169.254.169.254/meta", keys: sub.keys },
                { endpoint: "https://web.push.apple.com/safe", keys: sub.keys },
              ],
            }),
            "utf8",
          ),
        );
        yield* Effect.gen(function* () {
          const service = yield* WebPushService;
          const loaded = yield* service.listSubscriptions;
          expect(loaded[0]?.notificationEvents).toEqual(LEGACY_NOTIFICATION_EVENTS);
          expect(loaded.map((entry) => entry.endpoint)).toEqual([
            "https://web.push.apple.com/safe",
          ]);
        }).pipe(
          Effect.provide(
            layerWithOptions({
              stateDir: tamperedDir,
              fetchImpl: vi.fn(async () => new Response("", { status: 201 })),
            }),
          ),
        );

        // 4) Redirect errors and HTTP 302 responses fail immediately without retry or pruning.
        const redirectThrowFetch = vi.fn(async () => {
          throw new TypeError("fetch failed", { cause: new TypeError("unexpected redirect") });
        });
        yield* Effect.gen(function* () {
          const service = yield* WebPushService;
          const res = yield* service.sendTest();
          expect(res.ok).toBe(false);
          expect(res.removed).toBe(0);
          expect(res.results[0]?.removed).toBe(false);
          expect(res.results[0]?.statusCode).toBeNull();
          expect(res.results[0]?.error).toContain("redirects are blocked");
          expect(redirectThrowFetch).toHaveBeenCalledTimes(1);
        }).pipe(
          Effect.provide(
            layerWithOptions({ stateDir: tamperedDir, fetchImpl: redirectThrowFetch }),
          ),
        );

        const redirectStatusFetch = vi.fn(
          async () =>
            new Response(null, { status: 302, headers: { location: "http://127.0.0.1/internal" } }),
        );
        yield* Effect.gen(function* () {
          const service = yield* WebPushService;
          const res = yield* service.sendTest();
          expect(res.ok).toBe(false);
          expect(res.removed).toBe(0);
          expect(res.results[0]?.removed).toBe(false);
          expect(res.results[0]?.statusCode).toBe(302);
          expect(res.results[0]?.error).toContain("redirects are blocked");
          expect(redirectStatusFetch).toHaveBeenCalledTimes(1);
        }).pipe(
          Effect.provide(
            layerWithOptions({ stateDir: tamperedDir, fetchImpl: redirectStatusFetch }),
          ),
        );

        // 5) Hung fetch times out via AbortSignal.timeout(timeoutMs), retries once, and fails cleanly.
        let timeoutAttempts = 0;
        const stalledFetch: typeof fetch = vi.fn(async (_input, init) => {
          timeoutAttempts += 1;
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
            });
          });
        });
        yield* Effect.gen(function* () {
          const service = yield* WebPushService;
          const res = yield* service.sendTest();
          expect(res.ok).toBe(false);
          expect(res.results[0]?.statusCode).toBeNull();
          expect(timeoutAttempts).toBe(2);
        }).pipe(
          Effect.provide(
            layerWithOptions({ stateDir: tamperedDir, fetchImpl: stalledFetch, timeoutMs: 60 }),
          ),
        );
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

  it.effect(
    "dispatches milestones concurrently without head-of-line blocking, bounds concurrency, enforces timeout, and survives defects",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const sub = makeTestSubscriberKeys();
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
          const ciphertextBody = init?.body instanceof Uint8Array ? init.body : new Uint8Array();
          const parsed = JSON.parse(
            decryptWebPushAes128Gcm({
              ciphertextBody,
              receiverPrivateKeyRaw: sub.privateKeyRaw,
              receiverPublicKeyRaw: sub.publicKeyRaw,
              authSecret: sub.authRaw,
            }),
          ) as { readonly body?: string };
          const label = parsed.body ?? "";

          if (label === "slow") {
            resolveSlowStarted();
            await slowGate;
            slowFinished = true;
            return new Response("", { status: 201 });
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
            return new Response("", { status: 201 });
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
            return new Response("", { status: 201 });
          }

          if (label === "after-crash") {
            resolveAfterCrash();
          }
          return new Response("", { status: 201 });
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
          const webPush = yield* WebPushService;
          const hub = yield* MilestoneHub.MilestoneHub;
          yield* webPush.subscribe({
            endpoint: "https://web.push.apple.com/concurrent-device",
            notificationEvents: LEGACY_NOTIFICATION_EVENTS,
            keys: sub.keys,
          });

          // 1) A stalled push must not block subsequent milestones (even > concurrency slots).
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
