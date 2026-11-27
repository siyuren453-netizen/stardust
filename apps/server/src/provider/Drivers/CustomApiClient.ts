// @effect-diagnostics nodeBuiltinImport:off -- DNS SSRF validation requires node:dns/promises lookup and node:net IP classification.
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeNet from "node:net";
import type { CustomApiProtocol } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
const DEFAULT_SCAN_TIMEOUT_MS = 15_000;
const DEFAULT_CHAT_TIMEOUT_MS = 180_000;
const MAX_SCANNED_MODELS = 500;
const ANTHROPIC_API_VERSION = "2023-06-01";
const DEFAULT_ANTHROPIC_MAX_TOKENS = 8_192;

const ALLOWED_LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const BLOCKED_METADATA_HOSTS = new Set([
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "metadata.azure.com",
  "metadata.nic.internal",
  "instance-data",
  "instance-data.ec2.internal",
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
  "fd00:ec2::254",
]);

export type CustomApiDnsLookup = (
  hostname: string,
) => Promise<ReadonlyArray<{ readonly address: string; readonly family: number }>>;

const defaultCustomApiDnsLookup: CustomApiDnsLookup = async (hostname) =>
  NodeDnsPromises.lookup(hostname, { all: true, verbatim: true });

export interface CustomApiUrlValidationOk {
  readonly ok: true;
  readonly normalizedUrl: string;
  readonly origin: string;
  readonly isLoopback: boolean;
}

export interface CustomApiUrlValidationError {
  readonly ok: false;
  readonly error: string;
}

export type CustomApiUrlValidationResult = CustomApiUrlValidationOk | CustomApiUrlValidationError;

export interface ScannedCustomApiModel {
  readonly slug: string;
  readonly name: string;
  readonly ownedBy?: string | undefined;
}

export interface CustomApiToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
  readonly rawArguments?: string | undefined;
}

export interface CustomApiToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface CustomApiChatMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string;
  readonly reasoning?: string | undefined;
  readonly toolCallId?: string | undefined;
  readonly toolName?: string | undefined;
  readonly toolCalls?: ReadonlyArray<CustomApiToolCall> | undefined;
}

export interface CustomApiUsage {
  readonly inputTokens?: number | undefined;
  readonly outputTokens?: number | undefined;
  readonly cachedInputTokens?: number | undefined;
  readonly reasoningTokens?: number | undefined;
}

export type CustomApiStreamDelta =
  | { readonly type: "text"; readonly delta: string }
  | { readonly type: "reasoning"; readonly delta: string };

export interface CustomApiChatRequest {
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey?: string | undefined;
  readonly model: string;
  readonly messages: ReadonlyArray<CustomApiChatMessage>;
  readonly tools?: ReadonlyArray<CustomApiToolDefinition> | undefined;
  readonly reasoningEffort?: string | undefined;
  readonly maxTokens?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onDelta?: ((delta: CustomApiStreamDelta) => void) | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
}

export interface CustomApiChatResult {
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls: ReadonlyArray<CustomApiToolCall>;
  readonly finishReason: string | null;
  readonly usage?: CustomApiUsage | undefined;
  readonly model?: string | undefined;
}

export interface CustomApiScanRequest {
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
}

export class CustomApiClientError extends Schema.TaggedError<CustomApiClientError>()(
  "CustomApiClientError",
  {
    message: Schema.String,
    code: Schema.String,
    status: Schema.optional(Schema.Number),
    retryAfterMs: Schema.optional(Schema.Number),
    retryable: Schema.optional(Schema.Boolean),
  },
) {}

export const isCustomApiClientError = Schema.is(CustomApiClientError);

export function toCustomApiClientError(
  cause: unknown,
  fallbackMessage?: string,
): CustomApiClientError {
  if (isCustomApiClientError(cause)) return cause;
  return new CustomApiClientError({
    message:
      cause instanceof Error ? cause.message : (fallbackMessage ?? "Custom API request failed."),
    code: "unknown_error",
    retryable: false,
  });
}

function parseIpv4Octets(host: string): readonly [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isBlockedIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && (b === 0 || b === 168)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIpv6(host: string): boolean {
  const groups = parseIpv6Groups(host);
  if (!groups) return true;

  if (groups.every((g) => g === 0)) return true;

  const isLoopback =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0 &&
    groups[7] === 1;
  if (isLoopback) return true;

  // IPv4-mapped IPv6 ::ffff:0:0/96
  const isIpv4Mapped =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff;
  if (isIpv4Mapped) {
    const g6 = groups[6]!;
    const g7 = groups[7]!;
    return isBlockedIpv4([(g6 >>> 8) & 0xff, g6 & 0xff, (g7 >>> 8) & 0xff, g7 & 0xff]);
  }

  const first = groups[0]!;
  // fe80::/10 (link-local), fec0::/10 (site-local), fc00::/7 (ULA incl. fd00:ec2::254), ff00::/8 (multicast)
  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xffc0) === 0xfec0) return true;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xff00) === 0xff00) return true;
  // 64:ff9b::/96 (NAT64)
  if (first === 0x0064 && groups[1] === 0xff9b) return true;

  return false;
}

function isBlockedIpAddress(ip: string): boolean {
  const version = NodeNet.isIP(ip);
  if (version === 4) {
    const octets = parseIpv4Octets(ip);
    return octets === null || isBlockedIpv4(octets);
  }
  if (version === 6) {
    return isBlockedIpv6(ip);
  }
  return true;
}

function normalizeUrlHost(parsed: URL): string {
  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  return rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
}

function parseIpv6Groups(rawHost: string): ReadonlyArray<number> | null {
  if (!rawHost.includes(":")) return null;
  const zoneIndex = rawHost.indexOf("%");
  const withoutZone = zoneIndex === -1 ? rawHost : rawHost.slice(0, zoneIndex);
  const parts = withoutZone.split("::");
  if (parts.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (segment === "") return [];
    const tokens = segment.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const ipv4 = parseIpv4Octets(token);
        if (!ipv4) return null;
        out.push(((ipv4[0] << 8) | ipv4[1]) >>> 0, ((ipv4[2] << 8) | ipv4[3]) >>> 0);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  const left = parseSegment(parts[0]!);
  if (!left) return null;
  if (parts.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSegment(parts[1]!);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

export function resolveEffectiveCustomApiBaseUrl(
  protocol: CustomApiProtocol,
  baseUrl: string | undefined,
): string {
  const trimmed = (baseUrl ?? "").trim();
  if (trimmed.length > 0) return trimmed;
  if (protocol === "ollama") return DEFAULT_OLLAMA_BASE_URL;
  return "";
}

export function validateCustomApiBaseUrl(rawUrl: string): CustomApiUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "Base URL is required." };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: "Base URL is too long." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Base URL must be a valid http:// or https:// URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// URLs are allowed." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Base URL must not include embedded credentials." };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: "Base URL must not include query parameters or fragments." };
  }

  const unwrappedHost = normalizeUrlHost(parsed);
  if (!unwrappedHost) {
    return { ok: false, error: "Base URL must include a valid hostname." };
  }

  const isLoopback = ALLOWED_LOOPBACK_HOSTS.has(unwrappedHost);
  if (!isLoopback) {
    if (
      BLOCKED_METADATA_HOSTS.has(unwrappedHost) ||
      unwrappedHost.endsWith(".internal") ||
      unwrappedHost.endsWith(".local") ||
      unwrappedHost.endsWith(".localhost")
    ) {
      return { ok: false, error: "Private or cloud metadata endpoints are blocked for security." };
    }

    if (NodeNet.isIP(unwrappedHost) !== 0 && isBlockedIpAddress(unwrappedHost)) {
      return {
        ok: false,
        error:
          "Private, loopback, link-local, and cloud metadata IP addresses are blocked for security.",
      };
    }
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const normalizedUrl = `${parsed.origin}${cleanPath}`;
  return {
    ok: true,
    normalizedUrl,
    origin: parsed.origin,
    isLoopback,
  };
}

async function verifyCustomApiDnsTarget(
  normalizedUrl: string,
  dnsLookup: CustomApiDnsLookup = defaultCustomApiDnsLookup,
): Promise<void> {
  const parsed = new URL(normalizedUrl);
  const host = normalizeUrlHost(parsed);
  if (ALLOWED_LOOPBACK_HOSTS.has(host)) {
    return;
  }
  if (NodeNet.isIP(host) !== 0) {
    if (isBlockedIpAddress(host)) {
      throw new CustomApiClientError({
        message: "目标地址指向内网、回环或云元数据 IP，出于安全已拦截。",
        code: "ssrf_blocked",
        status: 400,
        retryable: false,
      });
    }
    return;
  }
  let resolved: ReadonlyArray<{ readonly address: string; readonly family: number }>;
  try {
    resolved = await dnsLookup(host);
  } catch {
    throw new CustomApiClientError({
      message: `无法安全校验目标域名 DNS 解析结果（${host}），已拦截请求。`,
      code: "ssrf_blocked",
      status: 400,
      retryable: false,
    });
  }
  if (resolved.length === 0) {
    throw new CustomApiClientError({
      message: `无法解析目标域名（${host}），已拦截请求。`,
      code: "ssrf_blocked",
      status: 400,
      retryable: false,
    });
  }
  for (const record of resolved) {
    if (isBlockedIpAddress(record.address)) {
      throw new CustomApiClientError({
        message: `目标域名（${host}）解析到了内网、回环或云元数据 IP，出于安全已拦截。`,
        code: "ssrf_blocked",
        status: 400,
        retryable: false,
      });
    }
  }
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function buildOpenAiEndpoints(normalizedUrl: string): {
  readonly modelsUrls: ReadonlyArray<string>;
  readonly chatUrl: string;
} {
  const base = stripTrailingSlash(normalizedUrl);
  const parsed = new URL(base);
  const path = parsed.pathname.replace(/\/+$/, "");

  if (path.endsWith("/chat/completions")) {
    const prefix = base.slice(0, -"/chat/completions".length);
    return {
      modelsUrls: [`${prefix}/models`],
      chatUrl: base,
    };
  }
  if (path === "" || path === "/") {
    return {
      modelsUrls: [`${base}/v1/models`, `${base}/models`],
      chatUrl: `${base}/v1/chat/completions`,
    };
  }
  if (/\/v\d+(?:alpha|beta)?$/i.test(path)) {
    return {
      modelsUrls: [`${base}/models`],
      chatUrl: `${base}/chat/completions`,
    };
  }
  return {
    modelsUrls: [`${base}/models`, `${base}/v1/models`],
    chatUrl: `${base}/chat/completions`,
  };
}

function buildAnthropicEndpoints(normalizedUrl: string): {
  readonly modelsUrl: string;
  readonly messagesUrl: string;
} {
  const base = stripTrailingSlash(normalizedUrl);
  const parsed = new URL(base);
  const path = parsed.pathname.replace(/\/+$/, "");

  if (path.endsWith("/v1/messages")) {
    const prefix = base.slice(0, -"/messages".length);
    return { modelsUrl: `${prefix}/models`, messagesUrl: base };
  }
  if (path.endsWith("/messages")) {
    const prefix = base.slice(0, -"/messages".length);
    return { modelsUrl: `${prefix}/models`, messagesUrl: base };
  }
  if (path.endsWith("/v1")) {
    return { modelsUrl: `${base}/models`, messagesUrl: `${base}/messages` };
  }
  return { modelsUrl: `${base}/v1/models`, messagesUrl: `${base}/v1/messages` };
}

function buildOllamaEndpoints(normalizedUrl: string): {
  readonly tagsUrl: string;
  readonly fallbackModelsUrl: string;
  readonly chatUrl: string;
} {
  let root = stripTrailingSlash(normalizedUrl);
  if (root.endsWith("/api/chat")) {
    root = root.slice(0, -"/api/chat".length);
  } else if (root.endsWith("/api/tags")) {
    root = root.slice(0, -"/api/tags".length);
  } else if (root.endsWith("/api")) {
    root = root.slice(0, -"/api".length);
  } else if (root.endsWith("/v1")) {
    root = root.slice(0, -"/v1".length);
  }
  return {
    tagsUrl: `${root}/api/tags`,
    fallbackModelsUrl: `${root}/v1/models`,
    chatUrl: `${root}/api/chat`,
  };
}

function buildSignalWithTimeout(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  return AbortSignal.any([externalSignal, timeoutSignal]);
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isFinite(timestamp)) {
    // @effect-diagnostics-next-line globalDate:off -- HTTP Retry-After HTTP-date header parsing runs outside Effect runtime.
    return Math.max(0, timestamp - Date.now());
  }
  return undefined;
}

function sanitizeErrorSnippet(raw: string, apiKey?: string): string {
  let clean = raw;
  const trimmedKey = (apiKey ?? "").trim();
  if (trimmedKey.length >= 4) {
    clean = clean.replaceAll(trimmedKey, "[REDACTED]");
    const encodedKey = encodeURIComponent(trimmedKey);
    if (encodedKey !== trimmedKey) {
      clean = clean.replaceAll(encodedKey, "[REDACTED]");
    }
  }
  clean = clean
    .replace(/\b(Bearer|Basic)\s+[^\s,;]+/gi, "$1 [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED]")
    .trim();
  return clean.length > 400 ? `${clean.slice(0, 400)}...` : clean;
}

function extractErrorMessage(bodyText: string, status: number, apiKey?: string): string {
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    const err = parsed.error;
    if (typeof err === "string" && err.trim().length > 0) {
      return sanitizeErrorSnippet(err, apiKey);
    }
    if (err && typeof err === "object") {
      const msg = (err as Record<string, unknown>).message;
      if (typeof msg === "string" && msg.trim().length > 0) {
        return sanitizeErrorSnippet(msg, apiKey);
      }
    }
    if (typeof parsed.message === "string" && parsed.message.trim().length > 0) {
      return sanitizeErrorSnippet(parsed.message, apiKey);
    }
  } catch {
    // Plain text error body.
  }
  const snippet = sanitizeErrorSnippet(bodyText, apiKey);
  return snippet.length > 0
    ? `HTTP ${status}: ${snippet}`
    : `HTTP ${status} error from API endpoint.`;
}

const REDIRECT_BLOCKED_MESSAGE = "目标地址尝试重定向，出于安全已拦截。";

function isRedirectFetchCause(cause: unknown): boolean {
  let cursor: unknown = cause;
  for (let depth = 0; depth < 6 && cursor !== null && cursor !== undefined; depth++) {
    if (cursor instanceof Error) {
      const code = (cursor as Error & { readonly code?: unknown }).code;
      if (
        /redirect/i.test(cursor.message) ||
        /redirect/i.test(cursor.name) ||
        (typeof code === "string" && /redirect/i.test(code))
      ) {
        return true;
      }
      cursor = cursor.cause;
      continue;
    }
    if (typeof cursor === "object") {
      const record = cursor as Record<string, unknown>;
      if (
        (typeof record.message === "string" && /redirect/i.test(record.message)) ||
        (typeof record.code === "string" && /redirect/i.test(record.code))
      ) {
        return true;
      }
      cursor = record.cause;
      continue;
    }
    if (typeof cursor === "string" && /redirect/i.test(cursor)) {
      return true;
    }
    break;
  }
  return false;
}

function describeFetchErrorMessage(cause: unknown): string {
  if (cause instanceof Error) {
    const inner = cause.cause;
    if (
      cause.message === "fetch failed" &&
      inner instanceof Error &&
      inner.message.trim().length > 0
    ) {
      return `${cause.message} (${inner.message})`;
    }
    return cause.message;
  }
  return String(cause);
}

function toClientErrorFromFetch(
  cause: unknown,
  externalSignal?: AbortSignal,
  apiKey?: string,
): CustomApiClientError {
  if (isCustomApiClientError(cause)) return cause;
  if (externalSignal?.aborted) {
    return new CustomApiClientError({
      message: "Request was aborted.",
      code: "aborted",
      retryable: false,
    });
  }
  const errName = cause instanceof Error ? cause.name : "";
  if (errName === "TimeoutError" || errName === "AbortError") {
    return new CustomApiClientError({
      message: "API request timed out.",
      code: "timeout",
      retryable: true,
    });
  }
  if (isRedirectFetchCause(cause)) {
    return new CustomApiClientError({
      message: REDIRECT_BLOCKED_MESSAGE,
      code: "redirect_blocked",
      retryable: false,
    });
  }
  return new CustomApiClientError({
    message: `Could not reach API endpoint: ${sanitizeErrorSnippet(describeFetchErrorMessage(cause), apiKey)}`,
    code: "network_error",
    retryable: true,
  });
}

function buildAuthHeaders(
  protocol: CustomApiProtocol,
  apiKey: string | undefined,
): Record<string, string> {
  const key = (apiKey ?? "").trim();
  const headers: Record<string, string> = {
    accept: "application/json",
  };
  if (protocol === "anthropic-compatible") {
    headers["anthropic-version"] = ANTHROPIC_API_VERSION;
    if (key.length > 0) {
      headers["x-api-key"] = key;
    }
  } else if (key.length > 0) {
    headers.authorization = `Bearer ${key}`;
  }
  return headers;
}

function dedupeScannedModels(
  entries: ReadonlyArray<ScannedCustomApiModel>,
): ReadonlyArray<ScannedCustomApiModel> {
  const seen = new Set<string>();
  const result: ScannedCustomApiModel[] = [];
  for (const entry of entries) {
    const slug = entry.slug.trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    result.push({
      slug,
      name: entry.name.trim() || slug,
      ...(entry.ownedBy ? { ownedBy: entry.ownedBy } : {}),
    });
    if (result.length >= MAX_SCANNED_MODELS) break;
  }
  return result;
}

function parseOpenAiModelsPayload(payload: unknown): ReadonlyArray<ScannedCustomApiModel> {
  if (!payload || typeof payload !== "object") return [];
  const raw = payload as Record<string, unknown>;
  const list = Array.isArray(raw.data)
    ? raw.data
    : Array.isArray(raw.models)
      ? raw.models
      : Array.isArray(payload)
        ? payload
        : [];
  const models: ScannedCustomApiModel[] = [];
  for (const item of list) {
    if (typeof item === "string") {
      models.push({ slug: item, name: item });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const slug =
      typeof record.id === "string"
        ? record.id
        : typeof record.model === "string"
          ? record.model
          : typeof record.name === "string"
            ? record.name
            : "";
    if (!slug.trim()) continue;
    const display =
      typeof record.display_name === "string" && record.display_name.trim().length > 0
        ? record.display_name
        : typeof record.name === "string" && record.name.trim().length > 0
          ? record.name
          : slug;
    const ownedBy =
      typeof record.owned_by === "string" && record.owned_by.trim().length > 0
        ? record.owned_by.trim()
        : undefined;
    models.push({ slug: slug.trim(), name: display.trim(), ownedBy });
  }
  return dedupeScannedModels(models);
}

function parseOllamaTagsPayload(payload: unknown): ReadonlyArray<ScannedCustomApiModel> {
  if (!payload || typeof payload !== "object") return [];
  const raw = payload as Record<string, unknown>;
  const list = Array.isArray(raw.models) ? raw.models : [];
  const models: ScannedCustomApiModel[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const slug =
      typeof record.name === "string"
        ? record.name
        : typeof record.model === "string"
          ? record.model
          : "";
    if (!slug.trim()) continue;
    const details =
      record.details && typeof record.details === "object"
        ? (record.details as Record<string, unknown>)
        : undefined;
    const family =
      typeof details?.family === "string" && details.family.trim().length > 0
        ? details.family.trim()
        : undefined;
    models.push({
      slug: slug.trim(),
      name: slug.trim(),
      ownedBy: family,
    });
  }
  return dedupeScannedModels(models);
}

export async function scanCustomApiModels(
  request: CustomApiScanRequest,
): Promise<ReadonlyArray<ScannedCustomApiModel>> {
  const effectiveUrl = resolveEffectiveCustomApiBaseUrl(request.protocol, request.baseUrl);
  const validation = validateCustomApiBaseUrl(effectiveUrl);
  if (!validation.ok) {
    throw new CustomApiClientError({
      message: validation.error,
      code: "invalid_url",
      status: 400,
    });
  }
  await verifyCustomApiDnsTarget(validation.normalizedUrl, request.dnsLookup);

  const fetchFn = request.fetchImpl ?? fetch;
  const timeoutMs = request.timeoutMs ?? DEFAULT_SCAN_TIMEOUT_MS;
  const headers = buildAuthHeaders(request.protocol, request.apiKey);

  const fetchJson = async (
    url: string,
  ): Promise<{
    readonly status: number;
    readonly data: unknown;
    readonly text: string;
    readonly retryAfterMs?: number;
  }> => {
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: "GET",
        headers,
        redirect: "error",
        signal: buildSignalWithTimeout(timeoutMs, request.signal),
      });
    } catch (cause) {
      throw toClientErrorFromFetch(cause, request.signal, request.apiKey);
    }
    if (response.status >= 300 && response.status < 400) {
      throw new CustomApiClientError({
        message: REDIRECT_BLOCKED_MESSAGE,
        code: "redirect_blocked",
        status: response.status,
        retryable: false,
      });
    }
    const text = await response.text();
    const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    let data: unknown = null;
    try {
      data = text.trim().length > 0 ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return {
      status: response.status,
      data,
      text,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    };
  };

  if (request.protocol === "ollama") {
    const endpoints = buildOllamaEndpoints(validation.normalizedUrl);
    const primary = await fetchJson(endpoints.tagsUrl);
    if (primary.status >= 200 && primary.status < 300) {
      return parseOllamaTagsPayload(primary.data);
    }
    if (primary.status === 404) {
      const fallback = await fetchJson(endpoints.fallbackModelsUrl);
      if (fallback.status >= 200 && fallback.status < 300) {
        return parseOpenAiModelsPayload(fallback.data);
      }
      throw new CustomApiClientError({
        message: extractErrorMessage(fallback.text, fallback.status, request.apiKey),
        code: fallback.status === 401 || fallback.status === 403 ? "auth_error" : "http_error",
        status: fallback.status,
        retryAfterMs: fallback.retryAfterMs,
        retryable: fallback.status === 429 || fallback.status >= 500,
      });
    }
    throw new CustomApiClientError({
      message: extractErrorMessage(primary.text, primary.status, request.apiKey),
      code: primary.status === 401 || primary.status === 403 ? "auth_error" : "http_error",
      status: primary.status,
      retryAfterMs: primary.retryAfterMs,
      retryable: primary.status === 429 || primary.status >= 500,
    });
  }

  if (request.protocol === "anthropic-compatible") {
    const endpoints = buildAnthropicEndpoints(validation.normalizedUrl);
    const response = await fetchJson(endpoints.modelsUrl);
    if (response.status < 200 || response.status >= 300) {
      throw new CustomApiClientError({
        message: extractErrorMessage(response.text, response.status, request.apiKey),
        code:
          response.status === 401 || response.status === 403
            ? "auth_error"
            : response.status === 429
              ? "rate_limit"
              : "http_error",
        status: response.status,
        retryAfterMs: response.retryAfterMs,
        retryable: response.status === 429 || response.status >= 500,
      });
    }
    return parseOpenAiModelsPayload(response.data);
  }

  const endpoints = buildOpenAiEndpoints(validation.normalizedUrl);
  let lastFailure: CustomApiClientError | null = null;
  for (let i = 0; i < endpoints.modelsUrls.length; i++) {
    const url = endpoints.modelsUrls[i]!;
    const response = await fetchJson(url);
    if (response.status >= 200 && response.status < 300) {
      return parseOpenAiModelsPayload(response.data);
    }
    lastFailure = new CustomApiClientError({
      message: extractErrorMessage(response.text, response.status, request.apiKey),
      code:
        response.status === 401 || response.status === 403
          ? "auth_error"
          : response.status === 429
            ? "rate_limit"
            : "http_error",
      status: response.status,
      retryAfterMs: response.retryAfterMs,
      retryable: response.status === 429 || response.status >= 500,
    });
    if (response.status !== 404) {
      throw lastFailure;
    }
  }
  throw (
    lastFailure ??
    new CustomApiClientError({
      message: "Could not list models from endpoint.",
      code: "http_error",
    })
  );
}

const OPEN_THINK_TAGS = ["<think>", "<thinking>"];
const CLOSE_THINK_TAGS = ["</think>", "</thinking>"];

function findPartialSuffixLength(buffer: string, tags: ReadonlyArray<string>): number {
  const lower = buffer.toLowerCase();
  let maxMatch = 0;
  for (const tag of tags) {
    const maxLen = Math.min(tag.length - 1, lower.length);
    for (let len = maxLen; len >= 1; len--) {
      if (lower.endsWith(tag.slice(0, len))) {
        if (len > maxMatch) maxMatch = len;
        break;
      }
    }
  }
  return maxMatch;
}

/**
 * Stateful streaming extractor for `<think>...</think>` and `<thinking>...</thinking>` blocks
 * split across arbitrary chunk boundaries.
 */
export class ThinkTagStreamParser {
  private insideThink = false;
  private closeTag = "</think>";
  private buffer = "";

  push(chunk: string): { readonly text: string; readonly reasoning: string } {
    if (chunk.length === 0) return { text: "", reasoning: "" };
    this.buffer += chunk;
    let text = "";
    let reasoning = "";

    while (this.buffer.length > 0) {
      const lower = this.buffer.toLowerCase();
      if (!this.insideThink) {
        let bestIdx = -1;
        let matchedTag = "";
        for (const tag of OPEN_THINK_TAGS) {
          const idx = lower.indexOf(tag);
          if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
            bestIdx = idx;
            matchedTag = tag;
          }
        }
        if (bestIdx !== -1) {
          text += this.buffer.slice(0, bestIdx);
          this.buffer = this.buffer.slice(bestIdx + matchedTag.length);
          this.insideThink = true;
          this.closeTag = matchedTag === "<thinking>" ? "</thinking>" : "</think>";
          continue;
        }
        const keep = findPartialSuffixLength(this.buffer, OPEN_THINK_TAGS);
        if (keep > 0) {
          text += this.buffer.slice(0, this.buffer.length - keep);
          this.buffer = this.buffer.slice(this.buffer.length - keep);
        } else {
          text += this.buffer;
          this.buffer = "";
        }
        break;
      } else {
        const closeIdx = lower.indexOf(this.closeTag);
        if (closeIdx !== -1) {
          reasoning += this.buffer.slice(0, closeIdx);
          this.buffer = this.buffer.slice(closeIdx + this.closeTag.length);
          this.insideThink = false;
          continue;
        }
        const keep = findPartialSuffixLength(this.buffer, CLOSE_THINK_TAGS);
        if (keep > 0) {
          reasoning += this.buffer.slice(0, this.buffer.length - keep);
          this.buffer = this.buffer.slice(this.buffer.length - keep);
        } else {
          reasoning += this.buffer;
          this.buffer = "";
        }
        break;
      }
    }

    return { text, reasoning };
  }

  flush(): { readonly text: string; readonly reasoning: string } {
    if (this.buffer.length === 0) return { text: "", reasoning: "" };
    const remaining = this.buffer;
    this.buffer = "";
    return this.insideThink
      ? { text: "", reasoning: remaining }
      : { text: remaining, reasoning: "" };
  }
}

function safeParseToolArguments(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { _raw: trimmed };
  }
}

async function* iterateResponseLines(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let carry = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      carry += decoder.decode(value, { stream: true });
      let newlineIdx = carry.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = carry.slice(0, newlineIdx).replace(/\r$/, "");
        carry = carry.slice(newlineIdx + 1);
        yield line;
        newlineIdx = carry.indexOf("\n");
      }
    }
    carry += decoder.decode();
    if (carry.length > 0) {
      yield carry.replace(/\r$/, "");
    }
  } finally {
    reader.releaseLock();
  }
}

function mapOpenAiReasoningEffort(effort: string | undefined): string | undefined {
  if (!effort || effort === "off" || effort === "default") return undefined;
  switch (effort) {
    case "minimal":
    case "low":
    case "medium":
    case "high":
      return effort;
    case "xhigh":
    case "max":
      return "high";
    default:
      return undefined;
  }
}

function mapAnthropicThinkingBudget(effort: string | undefined): number | undefined {
  if (!effort || effort === "off" || effort === "default") return undefined;
  switch (effort) {
    case "minimal":
      return 1_024;
    case "low":
      return 2_048;
    case "medium":
      return 8_192;
    case "high":
      return 16_384;
    case "xhigh":
    case "max":
      return 32_768;
    default:
      return undefined;
  }
}

function formatOpenAiMessages(
  messages: ReadonlyArray<CustomApiChatMessage>,
): ReadonlyArray<Record<string, unknown>> {
  return messages.map((msg) => {
    if (msg.role === "tool") {
      return {
        role: "tool",
        tool_call_id: msg.toolCallId ?? "tool_call",
        content: msg.content,
      };
    }
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: msg.content.length > 0 ? msg.content : null,
        tool_calls: msg.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: {
            name: call.name,
            arguments: call.rawArguments ?? JSON.stringify(call.arguments),
          },
        })),
      };
    }
    return {
      role: msg.role,
      content: msg.content,
    };
  });
}

function formatAnthropicPayload(
  request: CustomApiChatRequest,
  includeThinking: boolean,
): Record<string, unknown> {
  const systemParts: string[] = [];
  const anthropicMessages: Array<{ role: "user" | "assistant"; content: unknown }> = [];

  for (const msg of request.messages) {
    if (msg.role === "system") {
      if (msg.content.trim().length > 0) systemParts.push(msg.content);
      continue;
    }
    if (msg.role === "user") {
      const prev = anthropicMessages[anthropicMessages.length - 1];
      if (prev && prev.role === "user" && Array.isArray(prev.content)) {
        (prev.content as Array<Record<string, unknown>>).push({ type: "text", text: msg.content });
      } else {
        anthropicMessages.push({
          role: "user",
          content: [{ type: "text", text: msg.content }],
        });
      }
      continue;
    }
    if (msg.role === "tool") {
      const block = {
        type: "tool_result",
        tool_use_id: msg.toolCallId ?? "tool_call",
        content: msg.content,
      };
      const prev = anthropicMessages[anthropicMessages.length - 1];
      if (prev && prev.role === "user" && Array.isArray(prev.content)) {
        (prev.content as Array<Record<string, unknown>>).push(block);
      } else {
        anthropicMessages.push({ role: "user", content: [block] });
      }
      continue;
    }
    // assistant
    const blocks: Array<Record<string, unknown>> = [];
    if (msg.content.length > 0) {
      blocks.push({ type: "text", text: msg.content });
    }
    if (msg.toolCalls) {
      for (const call of msg.toolCalls) {
        blocks.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: call.arguments,
        });
      }
    }
    if (blocks.length > 0) {
      anthropicMessages.push({ role: "assistant", content: blocks });
    }
  }

  const thinkingBudget = includeThinking
    ? mapAnthropicThinkingBudget(request.reasoningEffort)
    : undefined;
  const maxTokens =
    thinkingBudget !== undefined
      ? Math.max(request.maxTokens ?? DEFAULT_ANTHROPIC_MAX_TOKENS, thinkingBudget + 4_096)
      : (request.maxTokens ?? DEFAULT_ANTHROPIC_MAX_TOKENS);

  const payload: Record<string, unknown> = {
    model: request.model,
    max_tokens: maxTokens,
    stream: true,
    messages: anthropicMessages,
  };
  if (systemParts.length > 0) {
    payload.system = systemParts.join("\n\n");
  }
  if (thinkingBudget !== undefined) {
    payload.thinking = { type: "enabled", budget_tokens: thinkingBudget };
  }
  if (request.tools && request.tools.length > 0) {
    payload.tools = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }));
  }
  return payload;
}

function formatOllamaMessages(
  messages: ReadonlyArray<CustomApiChatMessage>,
): ReadonlyArray<Record<string, unknown>> {
  return messages.map((msg) => {
    if (msg.role === "tool") {
      return {
        role: "tool",
        content: msg.content,
        ...(msg.toolName ? { tool_name: msg.toolName } : {}),
      };
    }
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: msg.content,
        tool_calls: msg.toolCalls.map((call) => ({
          function: {
            name: call.name,
            arguments: call.arguments,
          },
        })),
      };
    }
    return {
      role: msg.role,
      content: msg.content,
    };
  });
}

async function consumeOpenAiResponse(
  response: Response,
  onDelta?: (delta: CustomApiStreamDelta) => void,
): Promise<CustomApiChatResult> {
  const thinkParser = new ThinkTagStreamParser();
  let text = "";
  let reasoning = "";
  let finishReason: string | null = null;
  let model: string | undefined;
  let usage: CustomApiUsage | undefined;

  const toolAccumulator = new Map<number, { id: string; name: string; rawArgs: string }>();

  const emitText = (raw: string) => {
    const parsed = thinkParser.push(raw);
    if (parsed.reasoning.length > 0) {
      reasoning += parsed.reasoning;
      onDelta?.({ type: "reasoning", delta: parsed.reasoning });
    }
    if (parsed.text.length > 0) {
      text += parsed.text;
      onDelta?.({ type: "text", delta: parsed.text });
    }
  };

  const emitReasoning = (raw: string) => {
    if (raw.length === 0) return;
    reasoning += raw;
    onDelta?.({ type: "reasoning", delta: raw });
  };

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (
    !response.body ||
    (!contentType.includes("text/event-stream") && contentType.includes("application/json"))
  ) {
    const json = (await response.json()) as Record<string, unknown>;
    if (typeof json.model === "string") model = json.model;
    const choices = Array.isArray(json.choices) ? json.choices : [];
    const first = choices[0] as Record<string, unknown> | undefined;
    const message = (first?.message ?? {}) as Record<string, unknown>;
    if (typeof first?.finish_reason === "string") finishReason = first.finish_reason;
    const reasoningField =
      typeof message.reasoning_content === "string"
        ? message.reasoning_content
        : typeof message.reasoning === "string"
          ? message.reasoning
          : "";
    emitReasoning(reasoningField);
    if (typeof message.content === "string") emitText(message.content);
    const flushed = thinkParser.flush();
    if (flushed.reasoning) {
      reasoning += flushed.reasoning;
      onDelta?.({ type: "reasoning", delta: flushed.reasoning });
    }
    if (flushed.text) {
      text += flushed.text;
      onDelta?.({ type: "text", delta: flushed.text });
    }
    const rawToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const toolCalls: CustomApiToolCall[] = [];
    for (let i = 0; i < rawToolCalls.length; i++) {
      const tc = rawToolCalls[i] as Record<string, unknown>;
      const fn = (tc.function ?? {}) as Record<string, unknown>;
      const name = typeof fn.name === "string" ? fn.name : "";
      if (!name) continue;
      const rawArgs =
        typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments ?? {});
      toolCalls.push({
        id: typeof tc.id === "string" && tc.id ? tc.id : `call_${i + 1}`,
        name,
        arguments: safeParseToolArguments(rawArgs),
        rawArguments: rawArgs,
      });
    }
    if (json.usage && typeof json.usage === "object") {
      const u = json.usage as Record<string, unknown>;
      usage = {
        inputTokens: typeof u.prompt_tokens === "number" ? u.prompt_tokens : undefined,
        outputTokens: typeof u.completion_tokens === "number" ? u.completion_tokens : undefined,
      };
    }
    return { text, reasoning, toolCalls, finishReason, usage, model };
  }

  for await (const line of iterateResponseLines(response.body)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(":")) continue;
    const dataText = trimmed.startsWith("data:") ? trimmed.slice(5).trim() : trimmed;
    if (dataText === "[DONE]") break;

    let chunk: Record<string, unknown>;
    try {
      chunk = JSON.parse(dataText) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (typeof chunk.model === "string") model = chunk.model;
    if (chunk.usage && typeof chunk.usage === "object") {
      const u = chunk.usage as Record<string, unknown>;
      const completionDetails =
        u.completion_tokens_details && typeof u.completion_tokens_details === "object"
          ? (u.completion_tokens_details as Record<string, unknown>)
          : undefined;
      const promptDetails =
        u.prompt_tokens_details && typeof u.prompt_tokens_details === "object"
          ? (u.prompt_tokens_details as Record<string, unknown>)
          : undefined;
      usage = {
        inputTokens: typeof u.prompt_tokens === "number" ? u.prompt_tokens : undefined,
        outputTokens: typeof u.completion_tokens === "number" ? u.completion_tokens : undefined,
        reasoningTokens:
          typeof completionDetails?.reasoning_tokens === "number"
            ? completionDetails.reasoning_tokens
            : undefined,
        cachedInputTokens:
          typeof promptDetails?.cached_tokens === "number"
            ? promptDetails.cached_tokens
            : undefined,
      };
    }

    const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
    const choice = choices[0] as Record<string, unknown> | undefined;
    if (!choice) continue;
    if (typeof choice.finish_reason === "string") {
      finishReason = choice.finish_reason;
    }
    const delta = (choice.delta ?? {}) as Record<string, unknown>;
    const reasoningDelta =
      typeof delta.reasoning_content === "string"
        ? delta.reasoning_content
        : typeof delta.reasoning === "string"
          ? delta.reasoning
          : "";
    if (reasoningDelta) emitReasoning(reasoningDelta);
    if (typeof delta.content === "string" && delta.content.length > 0) {
      emitText(delta.content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const item of delta.tool_calls) {
        if (!item || typeof item !== "object") continue;
        const tc = item as Record<string, unknown>;
        const index = typeof tc.index === "number" ? tc.index : toolAccumulator.size;
        const existing = toolAccumulator.get(index) ?? {
          id: `call_${index + 1}`,
          name: "",
          rawArgs: "",
        };
        if (typeof tc.id === "string" && tc.id.length > 0) {
          existing.id = tc.id;
        }
        if (tc.function && typeof tc.function === "object") {
          const fn = tc.function as Record<string, unknown>;
          if (typeof fn.name === "string" && fn.name.length > 0) {
            existing.name += fn.name;
          }
          if (typeof fn.arguments === "string") {
            existing.rawArgs += fn.arguments;
          }
        }
        toolAccumulator.set(index, existing);
      }
    }
  }

  const flushed = thinkParser.flush();
  if (flushed.reasoning) {
    reasoning += flushed.reasoning;
    onDelta?.({ type: "reasoning", delta: flushed.reasoning });
  }
  if (flushed.text) {
    text += flushed.text;
    onDelta?.({ type: "text", delta: flushed.text });
  }

  const toolCalls: CustomApiToolCall[] = [...toolAccumulator.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, entry]) => entry.name.trim().length > 0)
    .map(([, entry]) => ({
      id: entry.id,
      name: entry.name.trim(),
      arguments: safeParseToolArguments(entry.rawArgs),
      rawArguments: entry.rawArgs,
    }));

  return { text, reasoning, toolCalls, finishReason, usage, model };
}

async function consumeAnthropicResponse(
  response: Response,
  onDelta?: (delta: CustomApiStreamDelta) => void,
  apiKey?: string,
): Promise<CustomApiChatResult> {
  const thinkParser = new ThinkTagStreamParser();
  let text = "";
  let reasoning = "";
  let finishReason: string | null = null;
  let model: string | undefined;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let cachedInputTokens: number | undefined;

  const blocks = new Map<
    number,
    { type: "text" | "thinking" | "tool_use"; id?: string; name?: string; rawInput: string }
  >();

  const emitText = (raw: string) => {
    const parsed = thinkParser.push(raw);
    if (parsed.reasoning) {
      reasoning += parsed.reasoning;
      onDelta?.({ type: "reasoning", delta: parsed.reasoning });
    }
    if (parsed.text) {
      text += parsed.text;
      onDelta?.({ type: "text", delta: parsed.text });
    }
  };

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (
    !response.body ||
    (!contentType.includes("text/event-stream") && contentType.includes("application/json"))
  ) {
    const json = (await response.json()) as Record<string, unknown>;
    if (typeof json.model === "string") model = json.model;
    if (typeof json.stop_reason === "string") finishReason = json.stop_reason;
    const content = Array.isArray(json.content) ? json.content : [];
    const toolCalls: CustomApiToolCall[] = [];
    for (let i = 0; i < content.length; i++) {
      const block = content[i] as Record<string, unknown>;
      if (block.type === "thinking" && typeof block.thinking === "string") {
        reasoning += block.thinking;
        onDelta?.({ type: "reasoning", delta: block.thinking });
      } else if (block.type === "text" && typeof block.text === "string") {
        emitText(block.text);
      } else if (block.type === "tool_use" && typeof block.name === "string") {
        const inputObj =
          block.input && typeof block.input === "object" && !Array.isArray(block.input)
            ? (block.input as Record<string, unknown>)
            : {};
        toolCalls.push({
          id: typeof block.id === "string" && block.id ? block.id : `toolu_${i + 1}`,
          name: block.name,
          arguments: inputObj,
          rawArguments: JSON.stringify(inputObj),
        });
      }
    }
    const flushed = thinkParser.flush();
    if (flushed.reasoning) {
      reasoning += flushed.reasoning;
      onDelta?.({ type: "reasoning", delta: flushed.reasoning });
    }
    if (flushed.text) {
      text += flushed.text;
      onDelta?.({ type: "text", delta: flushed.text });
    }
    if (json.usage && typeof json.usage === "object") {
      const u = json.usage as Record<string, unknown>;
      inputTokens = typeof u.input_tokens === "number" ? u.input_tokens : undefined;
      outputTokens = typeof u.output_tokens === "number" ? u.output_tokens : undefined;
      cachedInputTokens =
        typeof u.cache_read_input_tokens === "number" ? u.cache_read_input_tokens : undefined;
    }
    return {
      text,
      reasoning,
      toolCalls,
      finishReason,
      usage:
        inputTokens !== undefined || outputTokens !== undefined
          ? { inputTokens, outputTokens, cachedInputTokens }
          : undefined,
      model,
    };
  }

  for await (const line of iterateResponseLines(response.body)) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("data:")) continue;
    const dataText = trimmed.slice(5).trim();
    if (!dataText || dataText === "[DONE]") continue;

    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(dataText) as Record<string, unknown>;
    } catch {
      continue;
    }

    const evtType = evt.type;
    if (evtType === "message_start" && evt.message && typeof evt.message === "object") {
      const msg = evt.message as Record<string, unknown>;
      if (typeof msg.model === "string") model = msg.model;
      if (msg.usage && typeof msg.usage === "object") {
        const u = msg.usage as Record<string, unknown>;
        if (typeof u.input_tokens === "number") inputTokens = u.input_tokens;
        if (typeof u.cache_read_input_tokens === "number")
          cachedInputTokens = u.cache_read_input_tokens;
      }
    } else if (evtType === "content_block_start") {
      const index = typeof evt.index === "number" ? evt.index : blocks.size;
      const block = (evt.content_block ?? {}) as Record<string, unknown>;
      if (block.type === "tool_use") {
        blocks.set(index, {
          type: "tool_use",
          id: typeof block.id === "string" ? block.id : `toolu_${index + 1}`,
          name: typeof block.name === "string" ? block.name : "",
          rawInput: "",
        });
      } else if (block.type === "thinking") {
        blocks.set(index, { type: "thinking", rawInput: "" });
        if (typeof block.thinking === "string" && block.thinking.length > 0) {
          reasoning += block.thinking;
          onDelta?.({ type: "reasoning", delta: block.thinking });
        }
      } else {
        blocks.set(index, { type: "text", rawInput: "" });
        if (typeof block.text === "string" && block.text.length > 0) {
          emitText(block.text);
        }
      }
    } else if (evtType === "content_block_delta") {
      const index = typeof evt.index === "number" ? evt.index : 0;
      const delta = (evt.delta ?? {}) as Record<string, unknown>;
      if (delta.type === "text_delta" && typeof delta.text === "string") {
        emitText(delta.text);
      } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
        reasoning += delta.thinking;
        onDelta?.({ type: "reasoning", delta: delta.thinking });
      } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
        const entry = blocks.get(index);
        if (entry && entry.type === "tool_use") {
          entry.rawInput += delta.partial_json;
        }
      }
    } else if (evtType === "message_delta") {
      const delta = (evt.delta ?? {}) as Record<string, unknown>;
      if (typeof delta.stop_reason === "string") finishReason = delta.stop_reason;
      if (evt.usage && typeof evt.usage === "object") {
        const u = evt.usage as Record<string, unknown>;
        if (typeof u.output_tokens === "number") outputTokens = u.output_tokens;
      }
    } else if (evtType === "error") {
      const errObj = (evt.error ?? {}) as Record<string, unknown>;
      const msg = typeof errObj.message === "string" ? errObj.message : "Anthropic stream error";
      throw new CustomApiClientError({
        message: sanitizeErrorSnippet(msg, apiKey),
        code: typeof errObj.type === "string" ? errObj.type : "stream_error",
      });
    }
  }

  const flushed = thinkParser.flush();
  if (flushed.reasoning) {
    reasoning += flushed.reasoning;
    onDelta?.({ type: "reasoning", delta: flushed.reasoning });
  }
  if (flushed.text) {
    text += flushed.text;
    onDelta?.({ type: "text", delta: flushed.text });
  }

  const toolCalls: CustomApiToolCall[] = [...blocks.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, entry]) => entry.type === "tool_use" && Boolean(entry.name?.trim()))
    .map(([index, entry]) => ({
      id: entry.id ?? `toolu_${index + 1}`,
      name: entry.name!.trim(),
      arguments: safeParseToolArguments(entry.rawInput),
      rawArguments: entry.rawInput,
    }));

  return {
    text,
    reasoning,
    toolCalls,
    finishReason,
    usage:
      inputTokens !== undefined || outputTokens !== undefined
        ? { inputTokens, outputTokens, cachedInputTokens }
        : undefined,
    model,
  };
}

async function consumeOllamaResponse(
  response: Response,
  onDelta?: (delta: CustomApiStreamDelta) => void,
  apiKey?: string,
): Promise<CustomApiChatResult> {
  const thinkParser = new ThinkTagStreamParser();
  let text = "";
  let reasoning = "";
  let finishReason: string | null = null;
  let model: string | undefined;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  const toolCalls: CustomApiToolCall[] = [];

  const handleChunk = (chunk: Record<string, unknown>) => {
    if (typeof chunk.error === "string" && chunk.error.trim().length > 0) {
      throw new CustomApiClientError({
        message: sanitizeErrorSnippet(chunk.error, apiKey),
        code: "ollama_error",
      });
    }
    if (typeof chunk.model === "string") model = chunk.model;
    if (typeof chunk.done_reason === "string") finishReason = chunk.done_reason;
    if (typeof chunk.prompt_eval_count === "number") inputTokens = chunk.prompt_eval_count;
    if (typeof chunk.eval_count === "number") outputTokens = chunk.eval_count;

    const message =
      chunk.message && typeof chunk.message === "object"
        ? (chunk.message as Record<string, unknown>)
        : undefined;
    if (!message) return;

    if (typeof message.thinking === "string" && message.thinking.length > 0) {
      reasoning += message.thinking;
      onDelta?.({ type: "reasoning", delta: message.thinking });
    }
    if (typeof message.content === "string" && message.content.length > 0) {
      const parsed = thinkParser.push(message.content);
      if (parsed.reasoning) {
        reasoning += parsed.reasoning;
        onDelta?.({ type: "reasoning", delta: parsed.reasoning });
      }
      if (parsed.text) {
        text += parsed.text;
        onDelta?.({ type: "text", delta: parsed.text });
      }
    }
    if (Array.isArray(message.tool_calls)) {
      for (const rawCall of message.tool_calls) {
        if (!rawCall || typeof rawCall !== "object") continue;
        const tc = rawCall as Record<string, unknown>;
        const fn =
          tc.function && typeof tc.function === "object"
            ? (tc.function as Record<string, unknown>)
            : undefined;
        const name = typeof fn?.name === "string" ? fn.name.trim() : "";
        if (!name) continue;
        const rawArgs = fn?.arguments;
        const parsedArgs =
          rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
            ? (rawArgs as Record<string, unknown>)
            : typeof rawArgs === "string"
              ? safeParseToolArguments(rawArgs)
              : {};
        toolCalls.push({
          id: typeof tc.id === "string" && tc.id ? tc.id : `ollama_call_${toolCalls.length + 1}`,
          name,
          arguments: parsedArgs,
          rawArguments: JSON.stringify(parsedArgs),
        });
      }
    }
  };

  if (!response.body) {
    const json = (await response.json()) as Record<string, unknown>;
    handleChunk(json);
  } else {
    for await (const line of iterateResponseLines(response.body)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let chunk: Record<string, unknown>;
      try {
        chunk = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        continue;
      }
      handleChunk(chunk);
    }
  }

  const flushed = thinkParser.flush();
  if (flushed.reasoning) {
    reasoning += flushed.reasoning;
    onDelta?.({ type: "reasoning", delta: flushed.reasoning });
  }
  if (flushed.text) {
    text += flushed.text;
    onDelta?.({ type: "text", delta: flushed.text });
  }

  return {
    text,
    reasoning,
    toolCalls,
    finishReason,
    usage:
      inputTokens !== undefined || outputTokens !== undefined
        ? { inputTokens, outputTokens }
        : undefined,
    model,
  };
}

export async function streamCustomApiChat(
  request: CustomApiChatRequest,
): Promise<CustomApiChatResult> {
  const effectiveUrl = resolveEffectiveCustomApiBaseUrl(request.protocol, request.baseUrl);
  const validation = validateCustomApiBaseUrl(effectiveUrl);
  if (!validation.ok) {
    throw new CustomApiClientError({
      message: validation.error,
      code: "invalid_url",
      status: 400,
    });
  }
  await verifyCustomApiDnsTarget(validation.normalizedUrl, request.dnsLookup);

  const fetchFn = request.fetchImpl ?? fetch;
  const timeoutMs = request.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  const headers: Record<string, string> = {
    ...buildAuthHeaders(request.protocol, request.apiKey),
    "content-type": "application/json",
  };

  const postWithFallback = async (
    url: string,
    buildPayload: (withReasoningParam: boolean) => Record<string, unknown>,
    hasReasoningParam: boolean,
  ): Promise<Response> => {
    const send = async (withReasoning: boolean): Promise<Response> => {
      let response: Response;
      try {
        response = await fetchFn(url, {
          method: "POST",
          headers,
          body: JSON.stringify(buildPayload(withReasoning)),
          redirect: "error",
          signal: buildSignalWithTimeout(timeoutMs, request.signal),
        });
      } catch (cause) {
        throw toClientErrorFromFetch(cause, request.signal, request.apiKey);
      }
      if (response.status >= 300 && response.status < 400) {
        throw new CustomApiClientError({
          message: REDIRECT_BLOCKED_MESSAGE,
          code: "redirect_blocked",
          status: response.status,
          retryable: false,
        });
      }
      return response;
    };

    let response = await send(hasReasoningParam);
    if (!response.ok && response.status === 400 && hasReasoningParam) {
      const errorText = await response.text();
      if (/reasoning_effort|thinking|think|unsupported|unknown/i.test(errorText)) {
        response = await send(false);
      } else {
        throw new CustomApiClientError({
          message: extractErrorMessage(errorText, response.status, request.apiKey),
          code: "http_error",
          status: response.status,
          retryable: false,
        });
      }
    }

    if (!response.ok) {
      const errorText = await response.text();
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      throw new CustomApiClientError({
        message: extractErrorMessage(errorText, response.status, request.apiKey),
        code:
          response.status === 401 || response.status === 403
            ? "auth_error"
            : response.status === 429
              ? "rate_limit"
              : "http_error",
        status: response.status,
        retryAfterMs,
        retryable: response.status === 429 || response.status >= 500,
      });
    }
    return response;
  };

  if (request.protocol === "anthropic-compatible") {
    const endpoints = buildAnthropicEndpoints(validation.normalizedUrl);
    const hasThinking = mapAnthropicThinkingBudget(request.reasoningEffort) !== undefined;
    const response = await postWithFallback(
      endpoints.messagesUrl,
      (withThinking) => formatAnthropicPayload(request, withThinking),
      hasThinking,
    );
    return consumeAnthropicResponse(response, request.onDelta, request.apiKey);
  }

  if (request.protocol === "ollama") {
    const endpoints = buildOllamaEndpoints(validation.normalizedUrl);
    const hasThinkOption =
      request.reasoningEffort !== undefined && request.reasoningEffort !== "default";
    const response = await postWithFallback(
      endpoints.chatUrl,
      (withThink) => {
        const body: Record<string, unknown> = {
          model: request.model,
          messages: formatOllamaMessages(request.messages),
          stream: true,
        };
        if (withThink) {
          body.think = request.reasoningEffort !== "off";
        }
        if (request.tools && request.tools.length > 0) {
          body.tools = request.tools.map((tool) => ({
            type: "function",
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.inputSchema,
            },
          }));
        }
        return body;
      },
      hasThinkOption,
    );
    return consumeOllamaResponse(response, request.onDelta, request.apiKey);
  }

  const endpoints = buildOpenAiEndpoints(validation.normalizedUrl);
  const effort = mapOpenAiReasoningEffort(request.reasoningEffort);
  const response = await postWithFallback(
    endpoints.chatUrl,
    (withEffort) => {
      const body: Record<string, unknown> = {
        model: request.model,
        messages: formatOpenAiMessages(request.messages),
        stream: true,
        stream_options: { include_usage: true },
      };
      if (withEffort && effort) {
        body.reasoning_effort = effort;
      }
      if (request.maxTokens !== undefined) {
        body.max_tokens = request.maxTokens;
      }
      if (request.tools && request.tools.length > 0) {
        body.tools = request.tools.map((tool) => ({
          type: "function",
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema,
          },
        }));
      }
      return body;
    },
    effort !== undefined,
  );
  return consumeOpenAiResponse(response, request.onDelta);
}

export async function generateCustomApiText(input: {
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey?: string | undefined;
  readonly model: string;
  readonly prompt: string;
  readonly reasoningEffort?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
}): Promise<string> {
  const result = await streamCustomApiChat({
    protocol: input.protocol,
    baseUrl: input.baseUrl,
    apiKey: input.apiKey,
    model: input.model,
    messages: [{ role: "user", content: input.prompt }],
    reasoningEffort: input.reasoningEffort,
    timeoutMs: 60_000,
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    dnsLookup: input.dnsLookup,
  });
  return result.text;
}
