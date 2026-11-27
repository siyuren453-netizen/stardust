import * as NodeDnsPromises from "node:dns/promises";
import * as NodeNet from "node:net";

import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";

export type ThoughtTranslateMode = "machine" | "llm";
export type ThoughtTranslateKind = "thought" | "title";

export interface ThoughtTranslateRequestBody {
  readonly mode: ThoughtTranslateMode;
  readonly text: string;
  readonly targetLang?: string | undefined;
  readonly kind?: ThoughtTranslateKind | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly apiKey?: string | undefined;
}

export interface ThoughtDiagnoseRequestBody {
  readonly mode: ThoughtTranslateMode;
  readonly targetLang?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly apiKey?: string | undefined;
}

export interface UpstreamTargetValidationResult {
  readonly ok: true;
  readonly url: URL;
  readonly isLoopback: boolean;
}

export interface UpstreamTargetValidationFailure {
  readonly ok: false;
  readonly errorCode: "ssrf_blocked" | "invalid_url";
  readonly message: string;
}

export type DnsLookupFn = (
  hostname: string,
) => Promise<ReadonlyArray<{ readonly address: string; readonly family: number }>>;

export interface ThoughtTranslateRouteOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: DnsLookupFn | undefined;
  readonly maxConcurrency?: number | undefined;
  readonly maxQueue?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly diagnoseTimeoutMs?: number | undefined;
}

const DEFAULT_MAX_CONCURRENCY = 3;
const DEFAULT_MAX_QUEUE = 12;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_DIAGNOSE_TIMEOUT_MS = 10_000;
const MAX_TEXT_LENGTH = 16_000;
const MACHINE_CHUNK_LIMIT = 1_400;
const DEFAULT_TARGET_LANG = "zh-CN";
const MACHINE_TRANSLATE_ENDPOINT = "https://translate.googleapis.com/translate_a/single";

const ALLOWED_LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const BLOCKED_METADATA_HOSTS = new Set([
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
  "metadata.azure.com",
  "metadata.nic.internal",
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
  "fd00:ec2::254",
]);

function normalizeHostname(rawHostname: string): string {
  return rawHostname
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1")
    .replace(/\.+$/, "");
}

function parseIpv4Octets(ip: string): readonly [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    octets.push(value);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function isBlockedIpv4(ip: string, allowExactLoopback: boolean): boolean {
  if (allowExactLoopback && ip === "127.0.0.1") {
    return false;
  }
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b] = octets;

  // 0.0.0.0/8 (unspecified / "this host")
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (CGNAT + Alibaba Cloud metadata 100.100.100.200)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback range other than allowed exact 127.0.0.1)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local + AWS/GCP/Azure cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 & 192.0.2.0/24 & 192.168.0.0/16
  if (a === 192 && (b === 0 || b === 168)) return true;
  // 198.18.0.0/15 (benchmarking / internal)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved/broadcast)
  if (a >= 224) return true;

  return false;
}

function extractMappedIpv4FromIpv6(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (!lower.startsWith("::ffff:")) return null;
  const tail = lower.slice("::ffff:".length);
  if (NodeNet.isIPv4(tail)) {
    return tail;
  }
  const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
  if (!hexMatch) return null;
  const hi = Number.parseInt(hexMatch[1]!, 16);
  const lo = Number.parseInt(hexMatch[2]!, 16);
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

function isBlockedIpv6(ip: string, allowExactLoopback: boolean): boolean {
  const normalized = ip.toLowerCase().split("%")[0] ?? "";
  if (allowExactLoopback && normalized === "::1") {
    return false;
  }
  if (normalized === "::" || normalized === "0:0:0:0:0:0:0:0") return true;
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") return true;

  const mappedV4 = extractMappedIpv4FromIpv6(normalized);
  if (mappedV4 !== null) {
    return isBlockedIpv4(mappedV4, false);
  }

  const firstSegment = normalized.split(":")[0] ?? "";
  const firstHextet = firstSegment.length > 0 ? Number.parseInt(firstSegment, 16) : 0;
  if (!Number.isFinite(firstHextet)) return true;

  // fe80::/10 (link-local), fec0::/10 (site-local), fc00::/7 (ULA incl. fd00:ec2::254), ff00::/8 (multicast)
  if ((firstHextet & 0xffc0) === 0xfe80) return true;
  if ((firstHextet & 0xffc0) === 0xfec0) return true;
  if ((firstHextet & 0xfe00) === 0xfc00) return true;
  if ((firstHextet & 0xff00) === 0xff00) return true;
  // 64:ff9b::/96 (NAT64)
  if (normalized.startsWith("64:ff9b:")) return true;

  return false;
}

function isBlockedIpAddress(ip: string, allowExactLoopback: boolean): boolean {
  const ipVersion = NodeNet.isIP(ip);
  if (ipVersion === 4) {
    return isBlockedIpv4(ip, allowExactLoopback);
  }
  if (ipVersion === 6) {
    return isBlockedIpv6(ip, allowExactLoopback);
  }
  return true;
}

const defaultDnsLookup: DnsLookupFn = async (hostname) => {
  const results = await NodeDnsPromises.lookup(hostname, { all: true, verbatim: true });
  return results;
};

export async function validateUpstreamTargetUrl(
  rawUrl: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup,
): Promise<UpstreamTargetValidationResult | UpstreamTargetValidationFailure> {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      errorCode: "invalid_url",
      message: "Translation endpoint URL is required.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      errorCode: "invalid_url",
      message: "Translation endpoint URL is malformed.",
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      errorCode: "ssrf_blocked",
      message: "Only HTTP and HTTPS translation endpoints are allowed.",
    };
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return {
      ok: false,
      errorCode: "ssrf_blocked",
      message: "Embedded credentials in endpoint URLs are not allowed.",
    };
  }

  const host = normalizeHostname(parsed.hostname);
  if (host.length === 0) {
    return {
      ok: false,
      errorCode: "invalid_url",
      message: "Translation endpoint hostname is missing.",
    };
  }

  if (ALLOWED_LOOPBACK_HOSTS.has(host)) {
    return { ok: true, url: parsed, isLoopback: true };
  }

  if (
    BLOCKED_METADATA_HOSTS.has(host) ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    host.endsWith(".localhost")
  ) {
    return {
      ok: false,
      errorCode: "ssrf_blocked",
      message: `Blocked private or metadata endpoint host: ${host}`,
    };
  }

  const literalIpVersion = NodeNet.isIP(host);
  if (literalIpVersion !== 0) {
    if (isBlockedIpAddress(host, false)) {
      return {
        ok: false,
        errorCode: "ssrf_blocked",
        message: `Blocked internal or reserved IP target: ${host}`,
      };
    }
    return { ok: true, url: parsed, isLoopback: false };
  }

  try {
    const resolved = await dnsLookup(host);
    if (resolved.length === 0) {
      return {
        ok: false,
        errorCode: "ssrf_blocked",
        message: `Could not resolve endpoint host safely: ${host}`,
      };
    }
    for (const record of resolved) {
      if (isBlockedIpAddress(record.address, false)) {
        return {
          ok: false,
          errorCode: "ssrf_blocked",
          message: `Blocked endpoint resolving to private or metadata IP (${host}).`,
        };
      }
    }
  } catch {
    return {
      ok: false,
      errorCode: "ssrf_blocked",
      message: `Unable to verify endpoint DNS target safely: ${host}`,
    };
  }

  return { ok: true, url: parsed, isLoopback: false };
}

export function normalizeLlmEndpointUrl(baseUrl: string): {
  readonly endpointUrl: string;
  readonly isOllamaNativeChat: boolean;
} {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/api/chat")) {
    return { endpointUrl: trimmed, isOllamaNativeChat: true };
  }
  if (trimmed.endsWith("/chat/completions")) {
    return { endpointUrl: trimmed, isOllamaNativeChat: false };
  }
  if (trimmed.endsWith("/v1")) {
    return { endpointUrl: `${trimmed}/chat/completions`, isOllamaNativeChat: false };
  }
  return { endpointUrl: `${trimmed}/v1/chat/completions`, isOllamaNativeChat: false };
}

function sanitizeTargetLabel(url: URL): string {
  return `${url.protocol}//${url.host}${url.pathname}`;
}

interface GateWaiter {
  readonly tryAcquire: () => boolean;
}

class ConcurrencyGate {
  private active = 0;
  private readonly waiters: GateWaiter[] = [];
  private readonly maxConcurrency: number;
  private readonly maxQueue: number;

  constructor(maxConcurrency: number, maxQueue: number) {
    this.maxConcurrency = maxConcurrency;
    this.maxQueue = maxQueue;
  }

  private releaseSlot(): void {
    while (this.waiters.length > 0) {
      const next = this.waiters.shift()!;
      if (next.tryAcquire()) {
        return;
      }
    }
    this.active -= 1;
  }

  async run<T>(
    task: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly reason: "queue_full" | "aborted" }
  > {
    if (signal?.aborted) {
      return { ok: false, reason: "aborted" };
    }

    if (this.active < this.maxConcurrency) {
      this.active += 1;
    } else {
      if (this.waiters.length >= this.maxQueue) {
        return { ok: false, reason: "queue_full" };
      }
      const acquired = await new Promise<boolean>((resolve) => {
        let settled = false;
        const cleanup = () => {
          signal?.removeEventListener("abort", onAbort);
        };
        const waiter: GateWaiter = {
          tryAcquire: () => {
            if (settled || signal?.aborted) {
              return false;
            }
            settled = true;
            cleanup();
            resolve(true);
            return true;
          },
        };
        const onAbort = () => {
          if (settled) return;
          settled = true;
          cleanup();
          const index = this.waiters.indexOf(waiter);
          if (index !== -1) {
            this.waiters.splice(index, 1);
          }
          resolve(false);
        };
        this.waiters.push(waiter);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
      if (!acquired) {
        return { ok: false, reason: "aborted" };
      }
    }

    try {
      if (signal?.aborted) {
        return { ok: false, reason: "aborted" };
      }
      const value = await task();
      return { ok: true, value };
    } finally {
      this.releaseSlot();
    }
  }
}

interface UpstreamCallSuccess {
  readonly ok: true;
  readonly translatedText: string;
  readonly statusCode: number;
  readonly target: string;
}

interface UpstreamCallFailure {
  readonly ok: false;
  readonly status: number;
  readonly statusCode?: number | undefined;
  readonly target?: string | undefined;
  readonly errorCode:
    | "ssrf_blocked"
    | "invalid_request"
    | "redirect_blocked"
    | "timeout"
    | "aborted"
    | "upstream_error";
  readonly message: string;
}

type UpstreamCallResult = UpstreamCallSuccess | UpstreamCallFailure;

async function fetchWithoutRedirects(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  requestSignal?: AbortSignal,
): Promise<
  | { readonly ok: true; readonly response: Response }
  | {
      readonly ok: false;
      readonly errorCode: "redirect_blocked" | "timeout" | "aborted" | "upstream_error";
      readonly status: number;
      readonly statusCode?: number | undefined;
      readonly message: string;
    }
> {
  if (requestSignal?.aborted) {
    return {
      ok: false,
      errorCode: "aborted",
      status: 499,
      message: "Translation request was cancelled.",
    };
  }

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeoutSignal]) : timeoutSignal;

  try {
    const response = await fetchImpl(url, {
      ...init,
      redirect: "manual",
      signal,
    });
    if (response.status >= 300 && response.status < 400) {
      return {
        ok: false,
        errorCode: "redirect_blocked",
        status: 502,
        statusCode: response.status,
        message: "Upstream redirect blocked to prevent cross-origin credential leakage.",
      };
    }
    return { ok: true, response };
  } catch (error) {
    if (requestSignal?.aborted) {
      return {
        ok: false,
        errorCode: "aborted",
        status: 499,
        message: "Translation request was cancelled.",
      };
    }
    if (timeoutSignal.aborted) {
      return {
        ok: false,
        errorCode: "timeout",
        status: 504,
        message: `Translation upstream timed out after ${timeoutMs} ms.`,
      };
    }
    const detail = error instanceof Error ? error.message : "Network request failed.";
    return {
      ok: false,
      errorCode: "upstream_error",
      status: 502,
      message: `Failed to reach translation upstream: ${detail}`,
    };
  }
}

function splitTextForMachineTranslate(text: string): readonly string[] {
  if (text.length <= MACHINE_CHUNK_LIMIT) {
    return [text];
  }
  const paragraphs = text.split(/(\n{2,})/);
  const chunks: string[] = [];
  let buffer = "";

  for (const part of paragraphs) {
    if (part.length > MACHINE_CHUNK_LIMIT) {
      if (buffer.length > 0) {
        chunks.push(buffer);
        buffer = "";
      }
      for (let start = 0; start < part.length; start += MACHINE_CHUNK_LIMIT) {
        chunks.push(part.slice(start, start + MACHINE_CHUNK_LIMIT));
      }
      continue;
    }
    if (buffer.length + part.length > MACHINE_CHUNK_LIMIT && buffer.length > 0) {
      chunks.push(buffer);
      buffer = part;
    } else {
      buffer += part;
    }
  }
  if (buffer.length > 0) {
    chunks.push(buffer);
  }
  return chunks;
}

function extractMachineTranslatedText(payload: unknown): string | null {
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) {
    return null;
  }
  const pieces: string[] = [];
  for (const segment of payload[0]) {
    if (Array.isArray(segment) && typeof segment[0] === "string") {
      pieces.push(segment[0]);
    }
  }
  return pieces.length > 0 ? pieces.join("") : null;
}

async function runMachineTranslate(input: {
  readonly text: string;
  readonly targetLang: string;
  readonly fetchImpl: typeof fetch;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
}): Promise<UpstreamCallResult> {
  const chunks = splitTextForMachineTranslate(input.text);
  const translatedChunks: string[] = [];
  let lastStatusCode = 200;

  for (const chunk of chunks) {
    if (input.signal?.aborted) {
      return {
        ok: false,
        status: 499,
        target: MACHINE_TRANSLATE_ENDPOINT,
        errorCode: "aborted",
        message: "Translation request was cancelled.",
      };
    }
    if (chunk.trim().length === 0) {
      translatedChunks.push(chunk);
      continue;
    }
    const url = new URL(MACHINE_TRANSLATE_ENDPOINT);
    url.searchParams.set("client", "gtx");
    url.searchParams.set("sl", "auto");
    url.searchParams.set("tl", input.targetLang);
    url.searchParams.set("dt", "t");
    url.searchParams.set("q", chunk);

    const fetched = await fetchWithoutRedirects(
      input.fetchImpl,
      url.toString(),
      {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
      },
      input.timeoutMs,
      input.signal,
    );
    if (!fetched.ok) {
      return {
        ...fetched,
        target: MACHINE_TRANSLATE_ENDPOINT,
      };
    }

    lastStatusCode = fetched.response.status;
    if (!fetched.response.ok) {
      return {
        ok: false,
        status: 502,
        statusCode: fetched.response.status,
        target: MACHINE_TRANSLATE_ENDPOINT,
        errorCode: "upstream_error",
        message: `Machine translate endpoint returned HTTP ${fetched.response.status}.`,
      };
    }

    let parsed: unknown;
    try {
      parsed = await fetched.response.json();
    } catch {
      return {
        ok: false,
        status: 502,
        statusCode: fetched.response.status,
        target: MACHINE_TRANSLATE_ENDPOINT,
        errorCode: "upstream_error",
        message: "Machine translate endpoint returned unreadable JSON.",
      };
    }

    const translated = extractMachineTranslatedText(parsed);
    if (translated === null) {
      return {
        ok: false,
        status: 502,
        statusCode: fetched.response.status,
        target: MACHINE_TRANSLATE_ENDPOINT,
        errorCode: "upstream_error",
        message: "Machine translate response contained no translated segments.",
      };
    }
    translatedChunks.push(translated);
  }

  return {
    ok: true,
    translatedText: translatedChunks.join(""),
    statusCode: lastStatusCode,
    target: MACHINE_TRANSLATE_ENDPOINT,
  };
}

function buildLlmSystemPrompt(targetLang: string, kind: ThoughtTranslateKind): string {
  if (kind === "title") {
    return [
      `Translate the given coding conversation title or reasoning summary into concise natural ${targetLang}.`,
      "Preserve code identifiers, file paths, branch names, and command names verbatim.",
      "Output only the translated title with no quotes or extra explanation.",
    ].join(" ");
  }
  return [
    `Translate the given AI reasoning trace into accurate, concise technical ${targetLang}.`,
    "Preserve inline code, markdown structure, identifiers, and file path references (such as path/to/file.ts:42 or #L10-L20) verbatim.",
    "Output only the translation without preamble or commentary.",
  ].join(" ");
}

function extractLlmTranslatedText(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;

  // OpenAI-compatible chat completions response
  if (Array.isArray(record.choices) && record.choices.length > 0) {
    const first = record.choices[0];
    if (typeof first === "object" && first !== null) {
      const choice = first as Record<string, unknown>;
      const message = choice.message;
      if (typeof message === "object" && message !== null) {
        const content = (message as Record<string, unknown>).content;
        if (typeof content === "string" && content.trim().length > 0) {
          return content.trim();
        }
      }
      if (typeof choice.text === "string" && choice.text.trim().length > 0) {
        return choice.text.trim();
      }
    }
  }

  // Ollama native /api/chat response
  if (typeof record.message === "object" && record.message !== null) {
    const content = (record.message as Record<string, unknown>).content;
    if (typeof content === "string" && content.trim().length > 0) {
      return content.trim();
    }
  }

  if (typeof record.response === "string" && record.response.trim().length > 0) {
    return record.response.trim();
  }

  return null;
}

async function runLlmTranslate(input: {
  readonly text: string;
  readonly targetLang: string;
  readonly kind: ThoughtTranslateKind;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly fetchImpl: typeof fetch;
  readonly dnsLookup: DnsLookupFn;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
}): Promise<UpstreamCallResult> {
  if (input.signal?.aborted) {
    return {
      ok: false,
      status: 499,
      errorCode: "aborted",
      message: "Translation request was cancelled.",
    };
  }
  const model = input.model.trim();
  if (model.length === 0) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_request",
      message: "Model name is required for AI translation mode.",
    };
  }

  const normalized = normalizeLlmEndpointUrl(input.baseUrl);
  const validation = await validateUpstreamTargetUrl(normalized.endpointUrl, input.dnsLookup);
  if (input.signal?.aborted) {
    return {
      ok: false,
      status: 499,
      errorCode: "aborted",
      message: "Translation request was cancelled.",
    };
  }
  if (!validation.ok) {
    return {
      ok: false,
      status: 400,
      errorCode: validation.errorCode === "ssrf_blocked" ? "ssrf_blocked" : "invalid_request",
      message: validation.message,
    };
  }

  const target = sanitizeTargetLabel(validation.url);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const trimmedKey = input.apiKey.trim();
  if (trimmedKey.length > 0) {
    headers.Authorization = `Bearer ${trimmedKey}`;
  }

  const messages = [
    { role: "system", content: buildLlmSystemPrompt(input.targetLang, input.kind) },
    { role: "user", content: input.text },
  ];

  const payload = normalized.isOllamaNativeChat
    ? { model, messages, stream: false }
    : { model, messages, temperature: 0.1, stream: false };

  const fetched = await fetchWithoutRedirects(
    input.fetchImpl,
    validation.url.toString(),
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    },
    input.timeoutMs,
    input.signal,
  );

  if (!fetched.ok) {
    return { ...fetched, target };
  }

  if (!fetched.response.ok) {
    return {
      ok: false,
      status: 502,
      statusCode: fetched.response.status,
      target,
      errorCode: "upstream_error",
      message: `AI translation endpoint returned HTTP ${fetched.response.status}.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = await fetched.response.json();
  } catch {
    return {
      ok: false,
      status: 502,
      statusCode: fetched.response.status,
      target,
      errorCode: "upstream_error",
      message: "AI translation endpoint returned unreadable JSON.",
    };
  }

  const translatedText = extractLlmTranslatedText(parsed);
  if (translatedText === null) {
    return {
      ok: false,
      status: 502,
      statusCode: fetched.response.status,
      target,
      errorCode: "upstream_error",
      message: "AI translation response did not include translated content.",
    };
  }

  return {
    ok: true,
    translatedText,
    statusCode: fetched.response.status,
    target,
  };
}

function parseJsonBody(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  return raw as Record<string, unknown>;
}

function readMode(value: unknown): ThoughtTranslateMode | null {
  return value === "machine" || value === "llm" ? value : null;
}

function readKind(value: unknown): ThoughtTranslateKind {
  return value === "title" ? "title" : "thought";
}

function readTargetLang(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_TARGET_LANG;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 24 || !/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    return DEFAULT_TARGET_LANG;
  }
  return trimmed;
}

function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

export function makeThoughtTranslateRoutes(options: ThoughtTranslateRouteOptions = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
  const maxQueue = Math.max(0, options.maxQueue ?? DEFAULT_MAX_QUEUE);
  const timeoutMs = Math.max(100, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const diagnoseTimeoutMs = Math.max(100, options.diagnoseTimeoutMs ?? DEFAULT_DIAGNOSE_TIMEOUT_MS);
  const gate = new ConcurrencyGate(maxConcurrency, maxQueue);

  const translateRoute = HttpRouter.add(
    "POST",
    "/api/custom/translate",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = parseJsonBody(rawBody);
      if (!body) {
        return jsonNoStore(
          { ok: false, errorCode: "invalid_request", message: "Invalid JSON payload." },
          400,
        );
      }

      const mode = readMode(body.mode);
      const text = typeof body.text === "string" ? body.text : "";
      if (!mode || text.trim().length === 0) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            message: "Valid mode and non-empty text are required.",
          },
          400,
        );
      }
      if (text.length > MAX_TEXT_LENGTH) {
        return jsonNoStore(
          {
            ok: false,
            errorCode: "invalid_request",
            message: `Text exceeds maximum allowed length of ${MAX_TEXT_LENGTH} characters.`,
          },
          400,
        );
      }

      const targetLang = readTargetLang(body.targetLang);
      const kind = readKind(body.kind);
      const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl : "";
      const model = typeof body.model === "string" ? body.model : "";
      const apiKey = typeof body.apiKey === "string" ? body.apiKey : "";

      const startedAt = yield* Clock.currentTimeMillis;
      const gated = yield* Effect.promise((signal) =>
        gate.run(
          () =>
            mode === "machine"
              ? runMachineTranslate({ text, targetLang, fetchImpl, timeoutMs, signal })
              : runLlmTranslate({
                  text,
                  targetLang,
                  kind,
                  baseUrl,
                  model,
                  apiKey,
                  fetchImpl,
                  dnsLookup,
                  timeoutMs,
                  signal,
                }),
          signal,
        ),
      );

      const finishedAt = yield* Clock.currentTimeMillis;
      const latencyMs = Math.max(0, finishedAt - startedAt);
      if (!gated.ok) {
        if (gated.reason === "aborted") {
          return jsonNoStore(
            {
              ok: false,
              mode,
              latencyMs,
              errorCode: "aborted",
              message: "Translation request was cancelled.",
            },
            499,
          );
        }
        return jsonNoStore(
          {
            ok: false,
            mode,
            latencyMs,
            errorCode: "rate_limited",
            message: "Too many concurrent translation requests. Please retry shortly.",
          },
          429,
        );
      }

      const outcome = gated.value;
      if (!outcome.ok) {
        return jsonNoStore(
          {
            ok: false,
            mode,
            latencyMs,
            ...(outcome.statusCode !== undefined ? { statusCode: outcome.statusCode } : {}),
            ...(outcome.target !== undefined ? { target: outcome.target } : {}),
            errorCode: outcome.errorCode,
            message: outcome.message,
          },
          outcome.status,
        );
      }

      return jsonNoStore({
        ok: true,
        mode,
        translatedText: outcome.translatedText,
        latencyMs,
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(
            jsonNoStore(
              { ok: false, errorCode: "unauthorized", message: "Authentication required." },
              401,
            ),
          ),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonNoStore(
              { ok: false, errorCode: "forbidden", message: "Insufficient permission scope." },
              403,
            ),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonNoStore(
          { ok: false, errorCode: "internal_error", message: "Translation request failed." },
          500,
        ),
      ),
    ),
  );

  const diagnoseRoute = HttpRouter.add(
    "POST",
    "/api/custom/translate/diagnose",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = parseJsonBody(rawBody);
      if (!body) {
        return jsonNoStore(
          {
            ok: false,
            mode: "machine",
            latencyMs: 0,
            errorCode: "invalid_request",
            message: "Invalid JSON payload.",
          },
          400,
        );
      }

      const mode = readMode(body.mode);
      if (!mode) {
        return jsonNoStore(
          {
            ok: false,
            mode: "machine",
            latencyMs: 0,
            errorCode: "invalid_request",
            message: "Valid translation mode (machine or llm) is required.",
          },
          400,
        );
      }

      const targetLang = readTargetLang(body.targetLang);
      const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl : "";
      const model = typeof body.model === "string" ? body.model : "";
      const apiKey = typeof body.apiKey === "string" ? body.apiKey : "";
      const sampleInput = "Inspecting src/app.ts:12 before applying the fix.";

      const startedAt = yield* Clock.currentTimeMillis;
      const gated = yield* Effect.promise((signal) =>
        gate.run(
          () =>
            mode === "machine"
              ? runMachineTranslate({
                  text: sampleInput,
                  targetLang,
                  fetchImpl,
                  timeoutMs: diagnoseTimeoutMs,
                  signal,
                })
              : runLlmTranslate({
                  text: sampleInput,
                  targetLang,
                  kind: "thought",
                  baseUrl,
                  model,
                  apiKey,
                  fetchImpl,
                  dnsLookup,
                  timeoutMs: diagnoseTimeoutMs,
                  signal,
                }),
          signal,
        ),
      );

      const finishedAt = yield* Clock.currentTimeMillis;
      const latencyMs = Math.max(0, finishedAt - startedAt);
      if (!gated.ok) {
        if (gated.reason === "aborted") {
          return jsonNoStore(
            {
              ok: false,
              mode,
              latencyMs,
              errorCode: "aborted",
              message: "Translation request was cancelled.",
            },
            499,
          );
        }
        return jsonNoStore(
          {
            ok: false,
            mode,
            latencyMs,
            errorCode: "rate_limited",
            message: "Translation queue is busy. Retry diagnostics in a moment.",
          },
          429,
        );
      }

      const outcome = gated.value;
      if (!outcome.ok) {
        return jsonNoStore(
          {
            ok: false,
            mode,
            latencyMs,
            ...(outcome.statusCode !== undefined ? { statusCode: outcome.statusCode } : {}),
            ...(outcome.target !== undefined ? { target: outcome.target } : {}),
            errorCode: outcome.errorCode,
            message: outcome.message,
          },
          outcome.errorCode === "ssrf_blocked" || outcome.errorCode === "invalid_request"
            ? 400
            : 200,
        );
      }

      return jsonNoStore({
        ok: true,
        mode,
        latencyMs,
        statusCode: outcome.statusCode,
        target: outcome.target,
        sample: outcome.translatedText,
        message: "Translation endpoint is reachable.",
      });
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(
            jsonNoStore(
              { ok: false, errorCode: "unauthorized", message: "Authentication required." },
              401,
            ),
          ),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonNoStore(
              { ok: false, errorCode: "forbidden", message: "Insufficient permission scope." },
              403,
            ),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonNoStore(
          { ok: false, errorCode: "internal_error", message: "Translation request failed." },
          500,
        ),
      ),
    ),
  );

  return Layer.mergeAll(translateRoute, diagnoseRoute);
}

export const layerThoughtTranslateRoute = makeThoughtTranslateRoutes();
