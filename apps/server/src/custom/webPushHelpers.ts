// @effect-diagnostics nodeBuiltinImport:off - RFC 8291/8292 Web Push cryptography and VAPID signing require direct Node crypto APIs.
import * as NodeCrypto from "node:crypto";

import { isNotificationEvents, type NotificationEvents } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";

import { classifyEndpointHost } from "../egress.ts";

export const DEFAULT_VAPID_SUBJECT = "mailto:notifications@glimmer.app";
const DEFAULT_VAPID_EXPIRATION_SECONDS = 11 * 60 * 60; // Strictly within 12 hours.
const MAX_VAPID_EXPIRATION_SECONDS = 12 * 60 * 60;
const DEFAULT_RECORD_SIZE = 4096;
const MAX_WEB_PUSH_PLAINTEXT_BYTES = 3800;

export interface WebPushSubscriptionKeys {
  readonly p256dh: string;
  readonly auth: string;
}

export interface WebPushSubscriptionInput {
  readonly notificationEvents?: NotificationEvents;
  readonly endpoint: string;
  readonly keys: WebPushSubscriptionKeys;
  readonly expirationTime?: number | null | undefined;
  readonly userAgent?: string | undefined;
}

export interface StoredWebPushSubscription {
  readonly notificationEvents: NotificationEvents;
  readonly endpoint: string;
  readonly keys: WebPushSubscriptionKeys;
  readonly expirationTime: number | null;
  readonly userAgent?: string | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface VapidKeyPair {
  readonly publicKey: string;
  readonly privateKey: NodeCrypto.KeyObject;
  readonly privateJwk: NodeCrypto.JsonWebKey;
  readonly createdAt: string;
}

export function nowIsoString(): string {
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

export function validateWebPushEndpointUrl(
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
      ...(isNotificationEvents(record.notificationEvents)
        ? { notificationEvents: record.notificationEvents }
        : {}),
      keys: { p256dh, auth },
      expirationTime,
      ...(userAgent === undefined ? {} : { userAgent }),
    },
  };
}

export function encodeVapid(keyPair: VapidKeyPair): Uint8Array {
  const { publicKey, privateJwk, createdAt } = keyPair;
  return Buffer.from(JSON.stringify({ publicKey, privateJwk, createdAt }), "utf8");
}

export function decodeVapid(raw: string): VapidKeyPair {
  const keyPair = restoreVapidKeyPair(JSON.parse(raw));
  if (!keyPair) throw new Error("Invalid persisted Web Push key pair.");
  return keyPair;
}

export function prepareEncryptedPushRequest(input: {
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
