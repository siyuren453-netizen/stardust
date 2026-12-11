// @effect-diagnostics nodeBuiltinImport:off - RFC 8291/8292 Web Push cryptography, VAPID ES256 signing, and state persistence require direct Node crypto and filesystem APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { MilestoneEvent } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { checkEndpointDns, classifyEndpointHost, type EgressDnsLookup } from "../egress.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";

const DEFAULT_VAPID_SUBJECT = "mailto:notifications@glimmer.app";
const DEFAULT_VAPID_EXPIRATION_SECONDS = 11 * 60 * 60; // Strictly within 12 hours.
const MAX_VAPID_EXPIRATION_SECONDS = 12 * 60 * 60;
const DEFAULT_RECORD_SIZE = 4096;
const MAX_WEB_PUSH_PLAINTEXT_BYTES = 3800;
const DEFAULT_PUSH_TIMEOUT_MS = 10_000;
const WEB_PUSH_DISPATCH_CONCURRENCY = 4;
const VAPID_SECRET_NAME = "web-push-vapid";
const VAPID_FILE_NAME = "web-push-vapid.json";
const SUBSCRIPTIONS_FILE_NAME = "web-push-subscriptions.json";

const TAG_HASH_OFFSET_BASIS = 0xcbf29ce484222325n;
const TAG_HASH_PRIME = 0x100000001b3n;
const TAG_HASH_MASK = 0xffffffffffffffffn;

class WebPushPersistenceError extends Schema.TaggedError<WebPushPersistenceError>()(
  "WebPushPersistenceError",
  { cause: Schema.Defect() },
) {}

export class WebPushValidationError extends Schema.TaggedError<WebPushValidationError>()(
  "WebPushValidationError",
  {
    message: Schema.String,
  },
) {}

const WebPushWirePayloadJson = Schema.fromJsonString(
  Schema.Struct({
    title: Schema.String,
    body: Schema.String,
    url: Schema.String,
    tag: Schema.optional(Schema.String),
  }),
);
const encodeWirePayloadJson = Schema.encodeSync(WebPushWirePayloadJson);

export interface WebPushSubscriptionKeys {
  readonly p256dh: string;
  readonly auth: string;
}

export interface WebPushSubscriptionInput {
  readonly endpoint: string;
  readonly keys: WebPushSubscriptionKeys;
  readonly expirationTime?: number | null | undefined;
  readonly userAgent?: string | undefined;
}

export interface StoredWebPushSubscription {
  readonly endpoint: string;
  readonly keys: WebPushSubscriptionKeys;
  readonly expirationTime: number | null;
  readonly userAgent?: string | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WebPushPublicConfig {
  readonly supported: true;
  readonly vapidPublicKey: string;
  readonly subscriptionCount: number;
}

export interface WebPushNotificationPayload {
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly tag?: string | undefined;
}

export interface WebPushDeliveryResult {
  readonly endpoint: string;
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly removed: boolean;
  readonly error?: string | undefined;
}

export interface WebPushBroadcastResult {
  readonly ok: boolean;
  readonly attempted: number;
  readonly delivered: number;
  readonly removed: number;
  readonly results: ReadonlyArray<WebPushDeliveryResult>;
}

export interface VapidKeyPair {
  readonly publicKey: string;
  readonly privateKey: NodeCrypto.KeyObject;
  readonly privateJwk: NodeCrypto.JsonWebKey;
  readonly createdAt: string;
}

export interface WebPushRuntimeOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly subject?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly nowSeconds?: (() => number) | undefined;
  readonly dnsLookup?: EgressDnsLookup | undefined;
}

export interface WebPushServiceOptions extends WebPushRuntimeOptions {
  readonly stateDir: string;
}

function nowIsoString(): string {
  return DateTime.formatIso(DateTime.nowUnsafe());
}

function nowEpochSeconds(): number {
  return Math.floor(DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000);
}

export function toBase64Url(input: Uint8Array): string {
  return Buffer.from(input).toString("base64url");
}

export function fromBase64Url(input: string): Buffer | null {
  const trimmed = input.trim().replace(/=+$/u, "");
  if (trimmed.length === 0 || !/^[A-Za-z0-9_-]+$/u.test(trimmed)) {
    return null;
  }
  return Buffer.from(trimmed, "base64url");
}

function uncompressedPublicKeyFromJwk(jwk: NodeCrypto.JsonWebKey): Buffer | null {
  if (
    jwk.kty !== "EC" ||
    jwk.crv !== "P-256" ||
    typeof jwk.x !== "string" ||
    typeof jwk.y !== "string"
  ) {
    return null;
  }
  const x = fromBase64Url(jwk.x);
  const y = fromBase64Url(jwk.y);
  if (!x || !y || x.length !== 32 || y.length !== 32) {
    return null;
  }
  return Buffer.concat([Buffer.from([0x04]), x, y]);
}

export function generateVapidKeyPair(createdAt = nowIsoString()): VapidKeyPair {
  const { privateKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const privateJwk = privateKey.export({ format: "jwk" });
  const rawPublic = uncompressedPublicKeyFromJwk(privateJwk);
  if (!rawPublic || rawPublic.length !== 65 || typeof privateJwk.d !== "string") {
    throw new Error("Failed to derive uncompressed P-256 VAPID public key.");
  }
  return {
    publicKey: toBase64Url(rawPublic),
    privateKey,
    privateJwk,
    createdAt,
  };
}

function restoreVapidKeyPair(raw: unknown): VapidKeyPair | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.publicKey !== "string" || typeof record.privateJwk !== "object") {
    return null;
  }
  if (record.privateJwk === null || Array.isArray(record.privateJwk)) {
    return null;
  }
  const privateJwk = record.privateJwk as NodeCrypto.JsonWebKey;
  if (typeof privateJwk.d !== "string") {
    return null;
  }
  const derivedPublic = uncompressedPublicKeyFromJwk(privateJwk);
  if (!derivedPublic || derivedPublic.length !== 65) {
    return null;
  }
  const derivedPublicBase64Url = toBase64Url(derivedPublic);
  if (derivedPublicBase64Url !== record.publicKey) {
    return null;
  }
  try {
    const privateKey = NodeCrypto.createPrivateKey({ key: privateJwk, format: "jwk" });
    return {
      publicKey: derivedPublicBase64Url,
      privateKey,
      privateJwk,
      createdAt:
        typeof record.createdAt === "string" && record.createdAt.length > 0
          ? record.createdAt
          : nowIsoString(),
    };
  } catch {
    return null;
  }
}

export function buildVapidAuthorizationHeader(input: {
  readonly endpoint: string;
  readonly publicKey: string;
  readonly privateKey: NodeCrypto.KeyObject;
  readonly subject?: string | undefined;
  readonly nowSeconds?: number | undefined;
  readonly expirationSeconds?: number | undefined;
}): string {
  const parsed = new URL(input.endpoint);
  if (parsed.protocol !== "https:") {
    throw new Error("Web Push endpoint must use HTTPS.");
  }
  const nowSeconds = Math.floor(input.nowSeconds ?? nowEpochSeconds());
  const ttl = Math.max(
    60,
    Math.min(
      Math.floor(input.expirationSeconds ?? DEFAULT_VAPID_EXPIRATION_SECONDS),
      MAX_VAPID_EXPIRATION_SECONDS,
    ),
  );

  const headerEncoded = toBase64Url(
    Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" }), "utf8"),
  );
  const payloadEncoded = toBase64Url(
    Buffer.from(
      JSON.stringify({
        aud: parsed.origin,
        exp: nowSeconds + ttl,
        sub: input.subject ?? DEFAULT_VAPID_SUBJECT,
      }),
      "utf8",
    ),
  );
  const signingInput = `${headerEncoded}.${payloadEncoded}`;
  const signature = NodeCrypto.sign("sha256", Buffer.from(signingInput, "utf8"), {
    key: input.privateKey,
    dsaEncoding: "ieee-p1363",
  });
  const jwt = `${signingInput}.${toBase64Url(signature)}`;
  return `vapid t=${jwt}, k=${input.publicKey}`;
}

export interface EncryptWebPushOptions {
  readonly salt?: Uint8Array | undefined;
  readonly senderPrivateKeyRaw?: Uint8Array | undefined;
  readonly recordSize?: number | undefined;
}

/**
 * Encrypts a push message payload per RFC 8291 (aes128gcm content encoding) and RFC 8188.
 */
export function encryptWebPushPayload(
  plaintext: Uint8Array | string,
  keys: WebPushSubscriptionKeys,
  options: EncryptWebPushOptions = {},
): Uint8Array {
  const receiverPublicKey = fromBase64Url(keys.p256dh);
  if (!receiverPublicKey || receiverPublicKey.length !== 65 || receiverPublicKey[0] !== 0x04) {
    throw new Error(
      "Invalid subscription p256dh public key (expected 65-byte uncompressed P-256).",
    );
  }
  const authSecret = fromBase64Url(keys.auth);
  if (!authSecret || authSecret.length < 16) {
    throw new Error("Invalid subscription auth secret (expected at least 16 bytes).");
  }

  const plaintextBuf =
    typeof plaintext === "string" ? Buffer.from(plaintext, "utf8") : Buffer.from(plaintext);
  const recordSize = options.recordSize ?? DEFAULT_RECORD_SIZE;
  if (!Number.isInteger(recordSize) || recordSize < 18 || recordSize > 0xffffffff) {
    throw new Error("Invalid aes128gcm record size.");
  }
  if (
    plaintextBuf.length > MAX_WEB_PUSH_PLAINTEXT_BYTES ||
    plaintextBuf.length + 1 > recordSize - 16
  ) {
    throw new Error("Web Push plaintext exceeds maximum allowed record size.");
  }

  const ecdh = NodeCrypto.createECDH("prime256v1");
  if (options.senderPrivateKeyRaw) {
    ecdh.setPrivateKey(Buffer.from(options.senderPrivateKeyRaw));
  } else {
    ecdh.generateKeys();
  }
  const senderPublicKey = ecdh.getPublicKey();
  if (senderPublicKey.length !== 65 || senderPublicKey[0] !== 0x04) {
    throw new Error("Unexpected ephemeral P-256 sender public key length.");
  }

  const ecdhSecret = ecdh.computeSecret(receiverPublicKey);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    receiverPublicKey,
    senderPublicKey,
  ]);
  const ikm = Buffer.from(NodeCrypto.hkdfSync("sha256", ecdhSecret, authSecret, keyInfo, 32));

  const salt = options.salt ? Buffer.from(options.salt) : NodeCrypto.randomBytes(16);
  if (salt.length !== 16) {
    throw new Error("Web Push salt must be 16 bytes.");
  }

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

  // RFC 8188 last-record delimiter 0x02 with no trailing zero padding.
  const paddedPlaintext = Buffer.concat([plaintextBuf, Buffer.from([0x02])]);
  const cipher = NodeCrypto.createCipheriv("aes-128-gcm", cek, nonce);
  const encrypted = Buffer.concat([cipher.update(paddedPlaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const header = Buffer.alloc(16 + 4 + 1 + 65);
  salt.copy(header, 0);
  header.writeUInt32BE(recordSize, 16);
  header.writeUInt8(senderPublicKey.length, 20);
  senderPublicKey.copy(header, 21);

  return new Uint8Array(Buffer.concat([header, encrypted, authTag]));
}

function validateWebPushEndpointUrl(
  endpointRaw: string,
): { readonly ok: true; readonly url: string } | { readonly ok: false; readonly message: string } {
  const trimmed = endpointRaw.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) {
    return { ok: false, message: "Subscription endpoint must be a non-empty HTTPS URL." };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return { ok: false, message: "Subscription endpoint is not a valid URL." };
  }
  if (parsedUrl.protocol !== "https:") {
    return { ok: false, message: "Subscription endpoint must use HTTPS." };
  }
  if (parsedUrl.username.length > 0 || parsedUrl.password.length > 0) {
    return {
      ok: false,
      message: "Subscription endpoint has an invalid host or embedded credentials.",
    };
  }

  const { kind } = classifyEndpointHost(parsedUrl);
  if (kind === "missing") {
    return {
      ok: false,
      message: "Subscription endpoint has an invalid host or embedded credentials.",
    };
  }
  if (kind === "loopback") {
    return {
      ok: false,
      message: "Subscription endpoint cannot target a loopback address.",
    };
  }
  if (kind === "blocked_host") {
    return {
      ok: false,
      message: "Subscription endpoint cannot target a private, local, or metadata host.",
    };
  }
  if (kind === "blocked_ip") {
    return {
      ok: false,
      message: "Subscription endpoint cannot target a private, loopback, or reserved IP address.",
    };
  }

  return { ok: true, url: parsedUrl.toString() };
}

async function verifyWebPushEndpointDns(
  validatedUrl: string,
  options: {
    readonly dnsLookup?: EgressDnsLookup | undefined;
    readonly hasCustomFetch: boolean;
  },
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const parsed = new URL(validatedUrl);
  const { host, kind } = classifyEndpointHost(parsed);
  if (kind !== "dns") {
    return { ok: true };
  }

  // Avoid real system DNS calls when tests inject a mocked fetch implementation without dnsLookup.
  if (!options.dnsLookup && options.hasCustomFetch) {
    return { ok: true };
  }

  const dnsResult = await checkEndpointDns(parsed.hostname, options.dnsLookup, {
    allowProxyFakeIp: true,
  });
  if (dnsResult === "allowed") {
    return { ok: true };
  }
  const messages = {
    empty: `Unable to resolve Web Push endpoint host (${host}); blocked for security.`,
    blocked: `Web Push endpoint host (${host}) resolved to a private, loopback, or metadata IP; blocked for security.`,
    failed: `Unable to verify Web Push endpoint DNS (${host}); blocked for security.`,
  };
  return { ok: false, error: messages[dnsResult] };
}

function isRedirectFetchError(error: unknown): boolean {
  const seen = new Set<unknown>();
  const queue: unknown[] = [error];

  while (queue.length > 0 && seen.size < 12) {
    const current = queue.shift();
    if (current === null || current === undefined || seen.has(current)) {
      continue;
    }
    seen.add(current);

    if (typeof current === "string") {
      if (/redirect/i.test(current)) {
        return true;
      }
      continue;
    }

    if (typeof current === "object") {
      const record = current as {
        readonly message?: unknown;
        readonly cause?: unknown;
        readonly errors?: unknown;
      };
      if (typeof record.message === "string" && /redirect/i.test(record.message)) {
        return true;
      }
      if (record.cause !== undefined) {
        queue.push(record.cause);
      }
      if (Array.isArray(record.errors)) {
        for (const nested of record.errors) {
          queue.push(nested);
        }
      }
    }
  }

  return false;
}

export function validateWebPushSubscriptionInput(
  raw: unknown,
):
  | { readonly ok: true; readonly subscription: WebPushSubscriptionInput }
  | { readonly ok: false; readonly message: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, message: "Subscription payload must be a JSON object." };
  }
  const record = raw as Record<string, unknown>;
  const endpointRaw = typeof record.endpoint === "string" ? record.endpoint : "";
  const validatedEndpoint = validateWebPushEndpointUrl(endpointRaw);
  if (!validatedEndpoint.ok) {
    return validatedEndpoint;
  }

  if (typeof record.keys !== "object" || record.keys === null || Array.isArray(record.keys)) {
    return { ok: false, message: "Subscription keys (p256dh and auth) are required." };
  }
  const keysRecord = record.keys as Record<string, unknown>;
  const p256dh = typeof keysRecord.p256dh === "string" ? keysRecord.p256dh.trim() : "";
  const auth = typeof keysRecord.auth === "string" ? keysRecord.auth.trim() : "";
  if (p256dh.length === 0 || auth.length === 0) {
    return { ok: false, message: "Subscription keys.p256dh and keys.auth must be non-empty." };
  }

  const decodedP256dh = fromBase64Url(p256dh);
  if (!decodedP256dh || decodedP256dh.length !== 65 || decodedP256dh[0] !== 0x04) {
    return {
      ok: false,
      message: "Subscription keys.p256dh must be a valid 65-byte P-256 public key.",
    };
  }
  const decodedAuth = fromBase64Url(auth);
  if (!decodedAuth || decodedAuth.length < 16) {
    return {
      ok: false,
      message: "Subscription keys.auth must be a valid base64url secret (>= 16 bytes).",
    };
  }

  const expirationTime =
    typeof record.expirationTime === "number" && Number.isFinite(record.expirationTime)
      ? record.expirationTime
      : null;
  const userAgent =
    typeof record.userAgent === "string" && record.userAgent.trim().length > 0
      ? record.userAgent.trim().slice(0, 300)
      : undefined;

  return {
    ok: true,
    subscription: {
      endpoint: validatedEndpoint.url,
      keys: { p256dh, auth },
      expirationTime,
      ...(userAgent === undefined ? {} : { userAgent }),
    },
  };
}

/** Matches apps/web/src/threadNotifications.ts so client and server notifications coalesce by thread. */
export function webPushNotificationTag(environmentId: string, threadId: string): string {
  const key = `${environmentId}:${threadId}`;
  let hash = TAG_HASH_OFFSET_BASIS;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= BigInt(key.charCodeAt(index));
    hash = (hash * TAG_HASH_PRIME) & TAG_HASH_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

function truncateText(text: string, maxLength: number): string {
  const normalized = text.trim().replace(/\s+/gu, " ");
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function mapMilestoneToWebPushNotification(
  event: MilestoneEvent,
  input: {
    readonly environmentId: string;
    readonly threadTitle: string | null;
  },
): WebPushNotificationPayload | null {
  if (event.isSubagentChild || event.threadId === null) {
    return null;
  }

  let title: string | null = null;
  if (event.type === "thread.run_settled") {
    if (event.outcome === "completed") {
      title = "任务已完成";
    } else if (event.outcome === "failed") {
      title = "任务执行失败";
    }
  } else if (event.type === "thread.needs_input") {
    if (event.kind === "approval") {
      title = "需要你的审批";
    } else if (event.kind === "user_input") {
      title = "等待你的回复";
    }
  }

  if (title === null) {
    return null;
  }

  const rawBody = input.threadTitle?.trim() ?? "";
  const body = rawBody.length > 0 ? truncateText(rawBody, 140) : "点击查看会话详情";
  const url = `/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(event.threadId)}`;
  return {
    title,
    body,
    url,
    tag: webPushNotificationTag(input.environmentId, event.threadId),
  };
}

async function writeJsonAtomically(
  filePath: string,
  payload: unknown,
  mode?: number,
): Promise<void> {
  const directory = NodePath.dirname(filePath);
  await NodeFSP.mkdir(directory, { recursive: true });
  const tempPath = `${filePath}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    await NodeFSP.writeFile(tempPath, serialized, {
      encoding: "utf8",
      ...(mode === undefined ? {} : { mode }),
    });
    await NodeFSP.rename(tempPath, filePath);
  } finally {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
  }
}

function encodeVapid(keyPair: VapidKeyPair): Uint8Array {
  const { publicKey, privateJwk, createdAt } = keyPair;
  return Buffer.from(JSON.stringify({ publicKey, privateJwk, createdAt }), "utf8");
}

function decodeVapid(raw: string): VapidKeyPair {
  const keyPair = restoreVapidKeyPair(JSON.parse(raw));
  if (!keyPair) throw new Error("Invalid persisted Web Push key pair.");
  return keyPair;
}

const MAX_SUBSCRIPTIONS = 64;

function evictOldestSubscriptions(subscriptions: Map<string, StoredWebPushSubscription>) {
  const excess = subscriptions.size - MAX_SUBSCRIPTIONS;
  if (excess <= 0) return;
  const oldest = [...subscriptions.values()]
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
    .slice(0, excess);
  for (const entry of oldest) subscriptions.delete(entry.endpoint);
}

async function loadStoredSubscriptions(
  subscriptionsPath: string,
): Promise<StoredWebPushSubscription[]> {
  try {
    const raw = await NodeFSP.readFile(subscriptionsPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    const entries = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          Array.isArray((parsed as Record<string, unknown>).subscriptions)
        ? ((parsed as Record<string, unknown>).subscriptions as unknown[])
        : [];

    const deduped = new Map<string, StoredWebPushSubscription>();
    const fallbackNow = nowIsoString();
    for (const item of entries) {
      const validated = validateWebPushSubscriptionInput(item);
      if (!validated.ok) continue;
      const record = item as Record<string, unknown>;
      deduped.set(validated.subscription.endpoint, {
        endpoint: validated.subscription.endpoint,
        keys: validated.subscription.keys,
        expirationTime: validated.subscription.expirationTime ?? null,
        ...(validated.subscription.userAgent === undefined
          ? {}
          : { userAgent: validated.subscription.userAgent }),
        createdAt:
          typeof record.createdAt === "string" && record.createdAt.length > 0
            ? record.createdAt
            : fallbackNow,
        updatedAt:
          typeof record.updatedAt === "string" && record.updatedAt.length > 0
            ? record.updatedAt
            : fallbackNow,
      });
    }
    return [...deduped.values()];
  } catch {
    return [];
  }
}

function safeEndpointOrigin(endpoint: string): string {
  try {
    return new URL(endpoint).origin;
  } catch {
    return "invalid-endpoint";
  }
}

function prepareEncryptedPushRequest(input: {
  readonly subscription: StoredWebPushSubscription;
  readonly serializedPayload: string;
  readonly vapid: VapidKeyPair;
  readonly subject: string;
  readonly nowSeconds: number;
}):
  | { readonly ok: true; readonly encryptedBody: Uint8Array; readonly authorization: string }
  | { readonly ok: false; readonly error: string } {
  try {
    const encryptedBody = encryptWebPushPayload(input.serializedPayload, input.subscription.keys);
    const authorization = buildVapidAuthorizationHeader({
      endpoint: input.subscription.endpoint,
      publicKey: input.vapid.publicKey,
      privateKey: input.vapid.privateKey,
      subject: input.subject,
      nowSeconds: input.nowSeconds,
    });
    return { ok: true, encryptedBody, authorization };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Encryption failed.",
    };
  }
}

export class WebPushService extends Context.Service<
  WebPushService,
  {
    readonly getConfig: Effect.Effect<WebPushPublicConfig, WebPushPersistenceError>;
    readonly subscribe: (
      input: unknown,
    ) => Effect.Effect<
      { readonly endpoint: string; readonly subscriptionCount: number },
      WebPushValidationError | WebPushPersistenceError
    >;
    readonly unsubscribe: (
      endpoint: string,
    ) => Effect.Effect<
      { readonly removed: boolean; readonly subscriptionCount: number },
      WebPushPersistenceError
    >;
    readonly listSubscriptions: Effect.Effect<ReadonlyArray<StoredWebPushSubscription>>;
    readonly sendNotification: (
      payload: WebPushNotificationPayload,
      options?: { readonly endpoint?: string | undefined },
    ) => Effect.Effect<WebPushBroadcastResult, WebPushPersistenceError>;
    readonly sendTest: (options?: {
      readonly endpoint?: string | undefined;
    }) => Effect.Effect<WebPushBroadcastResult, WebPushPersistenceError>;
  }
>()("t3/custom/webPushService") {}

export const makeWebPushServiceForDir = Effect.fn("WebPushService.makeForDir")(function* (
  stateDir: string,
  options: WebPushRuntimeOptions = {},
) {
  const hasCustomFetch = options.fetchImpl !== undefined;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const subject = options.subject ?? DEFAULT_VAPID_SUBJECT;
  const timeoutMs = Math.max(50, options.timeoutMs ?? DEFAULT_PUSH_TIMEOUT_MS);
  const customNowSeconds = options.nowSeconds;

  const vapidPath = NodePath.join(stateDir, VAPID_FILE_NAME);
  const subscriptionsPath = NodePath.join(stateDir, SUBSCRIPTIONS_FILE_NAME);

  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const vapidLock = yield* Semaphore.make(1);
  const subscriptionLock = yield* Semaphore.make(1);
  const readVapid = secretStore.get(VAPID_SECRET_NAME).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(null),
        onSome: (bytes) => Effect.try(() => decodeVapid(Buffer.from(bytes).toString("utf8"))),
      }),
    ),
  );
  const createVapid = (keyPair: VapidKeyPair) =>
    secretStore.create(VAPID_SECRET_NAME, encodeVapid(keyPair)).pipe(
      Effect.as(keyPair),
      Effect.catch((cause) =>
        ServerSecretStore.isSecretAlreadyExistsError(cause)
          ? readVapid.pipe(
              Effect.flatMap((winner) => (winner ? Effect.succeed(winner) : Effect.fail(cause))),
            )
          : Effect.fail(cause),
      ),
    );
  const legacyVapid = yield* Effect.tryPromise({
    try: async () => {
      try {
        return await NodeFSP.readFile(vapidPath, "utf8");
      } catch (cause) {
        if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return null;
        throw cause;
      }
    },
    catch: (cause) => new WebPushPersistenceError({ cause }),
  });
  let vapid: VapidKeyPair | null = null;
  if (legacyVapid !== null) {
    vapid = yield* Effect.gen(function* () {
      const existing = yield* readVapid;
      const legacyKeyPair = existing
        ? null
        : yield* Effect.try(() => decodeVapid(legacyVapid)).pipe(
            Effect.catch(() =>
              Effect.logWarning("Invalid legacy Web Push key pair.").pipe(Effect.as(null)),
            ),
          );
      const keyPair = legacyKeyPair ? yield* createVapid(legacyKeyPair) : existing;
      yield* Effect.tryPromise(() => NodeFSP.rm(vapidPath, { force: true }));
      return keyPair;
    }).pipe(
      Effect.mapError((cause) => new WebPushPersistenceError({ cause })),
      Effect.uninterruptible,
    );
  }
  const getVapid = Effect.fn("WebPushService.getVapid")(
    function* () {
      vapid ??= (yield* readVapid) ?? (yield* createVapid(generateVapidKeyPair()));
      return vapid;
    },
    Effect.mapError((cause) => new WebPushPersistenceError({ cause })),
    Effect.uninterruptible,
    vapidLock.withPermit,
  );

  const initialSubscriptions = yield* Effect.promise(() =>
    loadStoredSubscriptions(subscriptionsPath),
  );
  let subscriptions = new Map<string, StoredWebPushSubscription>(
    initialSubscriptions.map((entry) => [entry.endpoint, entry]),
  );

  evictOldestSubscriptions(subscriptions);

  const persistSubscriptions = (next: Map<string, StoredWebPushSubscription>) =>
    Effect.tryPromise({
      try: () =>
        writeJsonAtomically(
          subscriptionsPath,
          { version: 1, subscriptions: [...next.values()] },
          0o600,
        ),
      catch: (cause) => new WebPushPersistenceError({ cause }),
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          subscriptions = next;
        }),
      ),
    );

  const getConfig: WebPushService["Service"]["getConfig"] = Effect.gen(function* () {
    const keyPair = yield* getVapid();
    return {
      supported: true as const,
      vapidPublicKey: keyPair.publicKey,
      subscriptionCount: subscriptions.size,
    };
  });

  const listSubscriptions: WebPushService["Service"]["listSubscriptions"] = Effect.sync(() => [
    ...subscriptions.values(),
  ]);

  const subscribe: WebPushService["Service"]["subscribe"] = Effect.fn("WebPushService.subscribe")(
    function* (rawInput) {
      const validated = validateWebPushSubscriptionInput(rawInput);
      if (!validated.ok) {
        return yield* new WebPushValidationError({ message: validated.message });
      }
      const dnsCheck = yield* Effect.promise(() =>
        verifyWebPushEndpointDns(validated.subscription.endpoint, {
          dnsLookup: options.dnsLookup,
          hasCustomFetch,
        }),
      );
      if (!dnsCheck.ok) {
        yield* Effect.logWarning("Blocked Web Push subscription by egress DNS check.", {
          origin: safeEndpointOrigin(validated.subscription.endpoint),
          error: dnsCheck.error,
        });
        return yield* new WebPushValidationError({ message: dnsCheck.error });
      }
      return yield* subscriptionLock.withPermit(
        Effect.gen(function* () {
          const now = DateTime.formatIso(yield* DateTime.now);
          const existing = subscriptions.get(validated.subscription.endpoint);
          const next: StoredWebPushSubscription = {
            endpoint: validated.subscription.endpoint,
            keys: validated.subscription.keys,
            expirationTime: validated.subscription.expirationTime ?? null,
            ...(validated.subscription.userAgent === undefined
              ? {}
              : { userAgent: validated.subscription.userAgent }),
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          };
          const updated = new Map(subscriptions);
          updated.delete(next.endpoint);
          updated.set(next.endpoint, next);
          evictOldestSubscriptions(updated);
          yield* persistSubscriptions(updated);
          return {
            endpoint: next.endpoint,
            subscriptionCount: subscriptions.size,
          };
        }).pipe(Effect.uninterruptible),
      );
    },
  );

  const unsubscribe: WebPushService["Service"]["unsubscribe"] = Effect.fn(
    "WebPushService.unsubscribe",
  )(
    function* (endpointRaw) {
      const endpoint = endpointRaw.trim();
      const updated = new Map(subscriptions);
      const removed = endpoint.length > 0 && updated.delete(endpoint);
      if (removed) yield* persistSubscriptions(updated);
      return { removed, subscriptionCount: subscriptions.size };
    },
    Effect.uninterruptible,
    subscriptionLock.withPermit,
  );

  const deliverSingle = Effect.fn("WebPushService.deliverSingle")(function* (
    subscription: StoredWebPushSubscription,
    serializedPayload: string,
    keyPair: VapidKeyPair,
  ): Effect.fn.Return<WebPushDeliveryResult> {
    const validatedEndpoint = validateWebPushEndpointUrl(subscription.endpoint);
    if (!validatedEndpoint.ok) {
      yield* Effect.logWarning("Blocked Web Push delivery due to invalid endpoint URL.", {
        origin: safeEndpointOrigin(subscription.endpoint),
        error: validatedEndpoint.message,
      });
      return {
        endpoint: subscription.endpoint,
        ok: false,
        statusCode: null,
        removed: false,
        error: validatedEndpoint.message,
      };
    }

    const dnsCheck = yield* Effect.promise(() =>
      verifyWebPushEndpointDns(validatedEndpoint.url, {
        dnsLookup: options.dnsLookup,
        hasCustomFetch,
      }),
    );
    if (!dnsCheck.ok) {
      yield* Effect.logWarning("Blocked Web Push delivery by egress DNS check.", {
        origin: safeEndpointOrigin(validatedEndpoint.url),
        error: dnsCheck.error,
      });
      return {
        endpoint: subscription.endpoint,
        ok: false,
        statusCode: null,
        removed: false,
        error: dnsCheck.error,
      };
    }

    const currentNowSeconds =
      customNowSeconds !== undefined
        ? customNowSeconds()
        : Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const prepared = prepareEncryptedPushRequest({
      subscription: { ...subscription, endpoint: validatedEndpoint.url },
      serializedPayload,
      vapid: keyPair,
      subject,
      nowSeconds: currentNowSeconds,
    });
    if (!prepared.ok) {
      yield* Effect.logWarning("Failed to prepare Web Push payload.", {
        origin: safeEndpointOrigin(validatedEndpoint.url),
        error: prepared.error,
      });
      return {
        endpoint: subscription.endpoint,
        ok: false,
        statusCode: null,
        removed: false,
        error: prepared.error,
      };
    }

    const requestBody = new Uint8Array(prepared.encryptedBody);
    const authorization = prepared.authorization;
    const outcome = yield* Effect.promise(async (fiberSignal): Promise<WebPushDeliveryResult> => {
      const attemptDelivery = async (): Promise<{
        readonly result: WebPushDeliveryResult;
        readonly retryable: boolean;
      }> => {
        try {
          const response = await fetchImpl(validatedEndpoint.url, {
            method: "POST",
            headers: {
              TTL: "300",
              Urgency: "high",
              "Content-Encoding": "aes128gcm",
              "Content-Type": "application/octet-stream",
              Authorization: authorization,
            },
            body: requestBody,
            redirect: "error",
            signal: AbortSignal.any([fiberSignal, AbortSignal.timeout(timeoutMs)]),
          });
          if (response.status >= 300 && response.status < 400) {
            return {
              result: {
                endpoint: subscription.endpoint,
                ok: false,
                statusCode: response.status,
                removed: false,
                error: "Web Push endpoint redirects are blocked for security.",
              },
              retryable: false,
            };
          }
          if (response.ok) {
            return {
              result: {
                endpoint: subscription.endpoint,
                ok: true,
                statusCode: response.status,
                removed: false,
              },
              retryable: false,
            };
          }
          const expired = response.status === 404 || response.status === 410;
          const responseText = await response
            .text()
            .then((text) => text.trim().slice(0, 200))
            .catch(() => "");
          return {
            result: {
              endpoint: subscription.endpoint,
              ok: false,
              statusCode: response.status,
              removed: expired,
              error:
                responseText.length > 0
                  ? `Push service returned HTTP ${response.status}: ${responseText}`
                  : `Push service returned HTTP ${response.status}.`,
            },
            retryable: false,
          };
        } catch (error) {
          const isRedirect = isRedirectFetchError(error);
          return {
            result: {
              endpoint: subscription.endpoint,
              ok: false,
              statusCode: null,
              removed: false,
              error: isRedirect
                ? "Web Push endpoint redirects are blocked for security."
                : error instanceof Error
                  ? error.message
                  : "Web Push delivery failed.",
            },
            retryable: !isRedirect && !fiberSignal.aborted,
          };
        }
      };

      const first = await attemptDelivery();
      // Retry once on transient transport/timeout errors (statusCode === null).
      if (!first.result.ok && first.result.statusCode === null && first.retryable) {
        return (await attemptDelivery()).result;
      }
      return first.result;
    });

    if (!outcome.ok && !outcome.removed) {
      yield* Effect.logWarning("Web Push notification delivery failed.", {
        origin: safeEndpointOrigin(subscription.endpoint),
        statusCode: outcome.statusCode,
        error: outcome.error,
      });
    }
    return outcome;
  });

  const sendNotification: WebPushService["Service"]["sendNotification"] = Effect.fn(
    "WebPushService.sendNotification",
  )(function* (payload, sendOptions) {
    const endpointFilter = sendOptions?.endpoint?.trim();
    const targets = endpointFilter
      ? (() => {
          const matched = subscriptions.get(endpointFilter);
          return matched ? [matched] : [];
        })()
      : [...subscriptions.values()];

    if (targets.length === 0) {
      return {
        ok: false,
        attempted: 0,
        delivered: 0,
        removed: 0,
        results: [],
      };
    }

    const serialized = encodeWirePayloadJson({
      title: payload.title,
      body: payload.body,
      url: payload.url,
      ...(payload.tag === undefined ? {} : { tag: payload.tag }),
    });

    const keyPair = yield* getVapid();
    const delivered = yield* Effect.forEach(
      targets,
      (subscription) => deliverSingle(subscription, serialized, keyPair),
      { concurrency: 6 },
    );

    const results = delivered.some((entry) => entry.removed)
      ? yield* subscriptionLock.withPermit(
          Effect.gen(function* () {
            const updated = new Map(subscriptions);
            const results = delivered.map((entry, index) => {
              if (!entry.removed) return entry;
              const removed =
                updated.get(entry.endpoint) === targets[index] && updated.delete(entry.endpoint);
              return { ...entry, removed };
            });
            if (updated.size !== subscriptions.size) yield* persistSubscriptions(updated);
            return results;
          }).pipe(Effect.uninterruptible),
        )
      : delivered;
    const removedCount = results.filter((entry) => entry.removed).length;

    const deliveredCount = results.filter((entry) => entry.ok).length;
    return {
      ok: deliveredCount > 0,
      attempted: results.length,
      delivered: deliveredCount,
      removed: removedCount,
      results,
    };
  });

  const sendTest: WebPushService["Service"]["sendTest"] = Effect.fn("WebPushService.sendTest")(
    function* (sendOptions) {
      return yield* sendNotification(
        {
          title: "微光测试通知",
          body: "后台推送通道已打通，锁屏或退出应用时也能收到任务提醒。",
          url: "/",
          tag: "stardust-web-push-test",
        },
        sendOptions,
      );
    },
  );

  return WebPushService.of({
    getConfig,
    subscribe,
    unsubscribe,
    listSubscriptions,
    sendNotification,
    sendTest,
  });
});

const makeWebPushService = Effect.fn("WebPushService.make")(function* (
  options: WebPushRuntimeOptions = {},
) {
  const config = yield* ServerConfig.ServerConfig;
  return yield* makeWebPushServiceForDir(config.stateDir, options);
});

export const layer = Layer.effect(WebPushService, makeWebPushService());

export const layerWithOptions = (options: WebPushServiceOptions) =>
  Layer.effect(WebPushService, makeWebPushServiceForDir(options.stateDir, options));

const startWebPushMilestoneDispatcher = Effect.fn("WebPushService.startMilestoneDispatcher")(
  function* () {
    const webPush = yield* WebPushService;
    const hub = yield* MilestoneHub.MilestoneHub;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
    const environmentId = yield* serverEnvironment.getEnvironmentId;

    const handleMilestone = Effect.fn("WebPushService.handleMilestone")(function* (
      event: MilestoneEvent,
    ) {
      // Fast-path filter before touching subscription list or projection store.
      const candidate = mapMilestoneToWebPushNotification(event, {
        environmentId,
        threadTitle: null,
      });
      if (candidate === null || event.threadId === null) {
        return;
      }

      const activeSubscriptions = yield* webPush.listSubscriptions;
      if (activeSubscriptions.length === 0) {
        return;
      }

      const thread = yield* projections
        .getThread(event.threadId)
        .pipe(Effect.orElseSucceed(() => null));
      const payload = mapMilestoneToWebPushNotification(event, {
        environmentId,
        threadTitle: thread?.title ?? null,
      });
      if (payload === null) {
        return;
      }

      yield* webPush.sendNotification(payload);
    });

    const events = yield* hub.subscribe();

    yield* forkParked(
      events.pipe(
        Stream.mapEffect(
          (event) =>
            handleMilestone(event).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Failed to dispatch Web Push notification for milestone.", {
                  milestoneId: event.id,
                  milestoneType: event.type,
                  cause,
                }),
              ),
            ),
          { concurrency: WEB_PUSH_DISPATCH_CONCURRENCY, unordered: true },
        ),
        Stream.runDrain,
        Effect.catchCause((cause) =>
          Effect.logWarning("Web Push milestone dispatcher stream stopped unexpectedly.", {
            cause,
          }),
        ),
      ),
    );
  },
);

export const layerMilestoneDispatcher = Layer.effectDiscard(startWebPushMilestoneDispatcher());
