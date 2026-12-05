// @effect-diagnostics nodeBuiltinImport:off - Content-hash translation cache requires node:crypto.
import * as Input from "./customInput.ts";
import * as NodeCrypto from "node:crypto";

import {
  AuthOrchestrationOperateScope,
  ClaudeSettings,
  CodexSettings,
  CustomApiSettings,
  isSecretReference,
  resolveProviderInstanceEnabled,
  type ClaudeCustomApiAuthMode,
  type CustomApiProtocol,
  type CustomModelSetting,
  type ProviderInstanceConfig,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import {
  checkEndpointDns,
  classifyEndpointHost,
  lookupEgressAddresses,
  type CheckEndpointDnsOptions,
  type EgressDnsLookup,
} from "../egress.ts";
import { authenticateRawRouteWithScope } from "../http.ts";
import { resolveEffectiveCustomApiBaseUrl } from "../provider/Drivers/CustomApiClient.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PersonalSyncService from "./personalSyncService.ts";

export type ThoughtTranslateMode = "machine" | "llm";
export type ThoughtTranslateKind = "thought" | "title";

export interface ThoughtTranslateRequestBody {
  readonly mode: ThoughtTranslateMode;
  readonly text: string;
  readonly targetLang?: string | undefined;
  readonly kind?: ThoughtTranslateKind | undefined;
  readonly forceRetry?: boolean | undefined;
  readonly isStreaming?: boolean | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly instanceId?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly apiKey?: string | undefined;
}

export interface ThoughtDiagnoseRequestBody {
  readonly mode: ThoughtTranslateMode;
  readonly targetLang?: string | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly instanceId?: string | undefined;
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

export type DnsLookupFn = EgressDnsLookup;

export interface ThoughtTranslateRouteOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: DnsLookupFn | undefined;
  readonly maxConcurrency?: number | undefined;
  readonly maxQueue?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly diagnoseTimeoutMs?: number | undefined;
  readonly llmChunkLimit?: number | undefined;
  readonly cacheMaxEntries?: number | undefined;
  readonly cacheTtlMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

const DEFAULT_MAX_CONCURRENCY = 3;
const DEFAULT_MAX_QUEUE = 12;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_DIAGNOSE_TIMEOUT_MS = 10_000;
const MAX_TEXT_LENGTH = 200_000;
const MACHINE_CHUNK_LIMIT = 1_400;
const DEFAULT_LLM_CHUNK_LIMIT = 12_000;
const DEFAULT_CACHE_MAX_ENTRIES = 512;
const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1_000;
const DEFAULT_TARGET_LANG = "zh-CN";
const MACHINE_TRANSLATE_ENDPOINT = "https://translate.googleapis.com/translate_a/single";
const ANTHROPIC_API_VERSION = "2023-06-01";
const DEFAULT_ANTHROPIC_MAX_TOKENS = 8_192;

const decodeCustomApiSettings = Schema.decodeUnknownOption(CustomApiSettings);
const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodexSettings = Schema.decodeUnknownOption(CodexSettings);

export async function validateUpstreamTargetUrl(
  rawUrl: string,
  dnsLookup: DnsLookupFn = lookupEgressAddresses,
  dnsOptions?: CheckEndpointDnsOptions,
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

  const { host, kind } = classifyEndpointHost(parsed);
  switch (kind) {
    case "missing":
      return {
        ok: false,
        errorCode: "invalid_url",
        message: "Translation endpoint hostname is missing.",
      };
    case "loopback":
      return { ok: true, url: parsed, isLoopback: true };
    case "public_ip":
      return { ok: true, url: parsed, isLoopback: false };
    case "blocked_host":
      return {
        ok: false,
        errorCode: "ssrf_blocked",
        message: `Blocked private or metadata endpoint host: ${host}`,
      };
    case "blocked_ip":
      return {
        ok: false,
        errorCode: "ssrf_blocked",
        message: `Blocked internal or reserved IP target: ${host}`,
      };
    case "dns": {
      const result = await checkEndpointDns(parsed.hostname, dnsLookup, {
        allowProxyFakeIp: true,
        ...dnsOptions,
      });
      if (result === "allowed") return { ok: true, url: parsed, isLoopback: false };
      const messages = {
        empty: `Could not resolve endpoint host safely: ${host}`,
        blocked: `Blocked endpoint resolving to private or metadata IP (${host}).`,
        failed: `Unable to verify endpoint DNS target safely: ${host}`,
      };
      return { ok: false, errorCode: "ssrf_blocked", message: messages[result] };
    }
  }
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

type LlmWireFormat = "openai" | "ollama" | "anthropic";

function resolveLlmEndpoint(
  baseUrl: string,
  protocol: CustomApiProtocol = "openai-compatible",
): {
  readonly endpointUrl: string;
  readonly format: LlmWireFormat;
} {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.length === 0) {
    return {
      endpointUrl: "",
      format: protocol === "anthropic-compatible" ? "anthropic" : "openai",
    };
  }
  if (protocol === "anthropic-compatible") {
    if (trimmed.endsWith("/messages")) {
      return { endpointUrl: trimmed, format: "anthropic" };
    }
    if (trimmed.endsWith("/v1")) {
      return { endpointUrl: `${trimmed}/messages`, format: "anthropic" };
    }
    return { endpointUrl: `${trimmed}/v1/messages`, format: "anthropic" };
  }
  const normalized = normalizeLlmEndpointUrl(trimmed);
  return {
    endpointUrl: normalized.endpointUrl,
    format: normalized.isOllamaNativeChat ? "ollama" : "openai",
  };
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

function isAsciiWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function sliceSafeEnd(text: string, start: number, maxEnd: number): number {
  if (maxEnd >= text.length) return text.length;
  const code = text.charCodeAt(maxEnd - 1);
  // Avoid splitting a UTF-16 surrogate pair across adjacent chunks.
  if (code >= 0xd800 && code <= 0xdbff && maxEnd - 1 > start) {
    return maxEnd - 1;
  }
  return maxEnd;
}

function findBestChunkEnd(text: string, start: number, limit: number): number {
  const maxEnd = Math.min(text.length, start + limit);
  if (maxEnd >= text.length) {
    return text.length;
  }

  let paragraphBreak = Math.max(
    text.lastIndexOf("\n\n", maxEnd),
    text.lastIndexOf("\r\n\r\n", maxEnd),
  );
  if (paragraphBreak > start) {
    while (
      paragraphBreak > start &&
      (text.charCodeAt(paragraphBreak - 1) === 0x0a || text.charCodeAt(paragraphBreak - 1) === 0x0d)
    ) {
      paragraphBreak -= 1;
    }
    if (paragraphBreak > start) {
      return paragraphBreak;
    }
  }

  let lineBreak = text.lastIndexOf("\n", maxEnd);
  if (lineBreak > start) {
    while (
      lineBreak > start &&
      (text.charCodeAt(lineBreak - 1) === 0x0a || text.charCodeAt(lineBreak - 1) === 0x0d)
    ) {
      lineBreak -= 1;
    }
    if (lineBreak > start) {
      return lineBreak;
    }
  }

  for (let idx = maxEnd - 1; idx >= start; idx -= 1) {
    const ch = text[idx]!;
    if (ch === "。" || ch === "！" || ch === "？" || ch === "；") {
      return idx + 1;
    }
    if (
      (ch === "." || ch === "!" || ch === "?" || ch === ";") &&
      idx + 1 < text.length &&
      isAsciiWhitespace(text.charCodeAt(idx + 1))
    ) {
      return idx + 1;
    }
  }

  for (let idx = maxEnd; idx > start; idx -= 1) {
    if (idx < text.length && (text.charCodeAt(idx) === 0x20 || text.charCodeAt(idx) === 0x09)) {
      let spaceStart = idx;
      while (
        spaceStart > start &&
        (text.charCodeAt(spaceStart - 1) === 0x20 || text.charCodeAt(spaceStart - 1) === 0x09)
      ) {
        spaceStart -= 1;
      }
      if (spaceStart > start) {
        return spaceStart;
      }
    }
  }

  return sliceSafeEnd(text, start, maxEnd);
}

export function splitTextForTranslate(text: string, limit: number): readonly string[] {
  const safeLimit = Math.max(2, Math.trunc(limit));
  if (text.length <= safeLimit) {
    return [text];
  }

  const chunks: string[] = [];
  let pos = 0;

  while (pos < text.length) {
    // Emit inter-chunk whitespace verbatim so upstream .trim() preserves formatting breaks.
    let wsEnd = pos;
    while (wsEnd < text.length && isAsciiWhitespace(text.charCodeAt(wsEnd))) {
      wsEnd += 1;
    }
    if (wsEnd > pos) {
      chunks.push(text.slice(pos, wsEnd));
      pos = wsEnd;
      if (pos >= text.length) break;
    }

    if (text.length - pos <= safeLimit) {
      chunks.push(text.slice(pos));
      break;
    }

    const end = findBestChunkEnd(text, pos, safeLimit);
    chunks.push(text.slice(pos, end));
    pos = end;
  }

  return chunks;
}

function splitTextForMachineTranslate(text: string): readonly string[] {
  return splitTextForTranslate(text, MACHINE_CHUNK_LIMIT);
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

  // Anthropic-compatible /v1/messages response
  if (Array.isArray(record.content)) {
    const textParts: string[] = [];
    for (const block of record.content) {
      if (
        typeof block === "object" &&
        block !== null &&
        (block as Record<string, unknown>).type === "text" &&
        typeof (block as Record<string, unknown>).text === "string"
      ) {
        textParts.push((block as Record<string, unknown>).text as string);
      }
    }
    const joined = textParts.join("").trim();
    if (joined.length > 0) {
      return joined;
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
  readonly protocol?: CustomApiProtocol | undefined;
  readonly authMode?: ClaudeCustomApiAuthMode | undefined;
  readonly chunkLimit?: number | undefined;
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

  const endpoint = resolveLlmEndpoint(input.baseUrl, input.protocol ?? "openai-compatible");
  const validation = await validateUpstreamTargetUrl(endpoint.endpointUrl, input.dnsLookup);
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
  if (endpoint.format === "anthropic") {
    headers["anthropic-version"] = ANTHROPIC_API_VERSION;
    if (trimmedKey.length > 0) {
      if (input.authMode === "auth-token") {
        headers.Authorization = `Bearer ${trimmedKey}`;
      } else {
        headers["x-api-key"] = trimmedKey;
      }
    }
  } else if (trimmedKey.length > 0) {
    headers.Authorization = `Bearer ${trimmedKey}`;
  }

  const systemPrompt = buildLlmSystemPrompt(input.targetLang, input.kind);
  const chunks = splitTextForTranslate(input.text, input.chunkLimit ?? DEFAULT_LLM_CHUNK_LIMIT);
  const translatedChunks: string[] = [];
  let lastStatusCode = 200;

  for (const chunk of chunks) {
    if (input.signal?.aborted) {
      return {
        ok: false,
        status: 499,
        target,
        errorCode: "aborted",
        message: "Translation request was cancelled.",
      };
    }
    if (chunk.trim().length === 0) {
      translatedChunks.push(chunk);
      continue;
    }

    const payload =
      endpoint.format === "anthropic"
        ? {
            model,
            max_tokens: DEFAULT_ANTHROPIC_MAX_TOKENS,
            system: systemPrompt,
            messages: [{ role: "user", content: chunk }],
          }
        : endpoint.format === "ollama"
          ? {
              model,
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: chunk },
              ],
              stream: false,
            }
          : {
              model,
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: chunk },
              ],
              temperature: 0.1,
              stream: false,
            };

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

    lastStatusCode = fetched.response.status;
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
    translatedChunks.push(translatedText);
  }

  return {
    ok: true,
    translatedText: translatedChunks.join(""),
    statusCode: lastStatusCode,
    target,
  };
}

const decodeTranslation = Schema.decodeUnknownOption(
  Schema.Struct({
    mode: Schema.Literals(["machine", "llm"]),
    kind: Schema.optionalKey(Schema.Literals(["thought", "title"])),
    text: Input.optionalString(MAX_TEXT_LENGTH),
    targetLang: Schema.optionalKey(
      Input.boundedString(24).check(Schema.isPattern(/^[A-Za-z0-9_-]+$/u)),
    ),
    forceRetry: Schema.optionalKey(Schema.Boolean),
    isStreaming: Schema.optionalKey(Schema.Boolean),
    providerInstanceId: Input.optionalString(256),
    instanceId: Input.optionalString(256),
    baseUrl: Input.optionalString(4096),
    model: Input.optionalString(256),
    apiKey: Input.optionalString(8192),
  }),
);
function readOptionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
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

interface TranslationCacheEntry {
  readonly translatedText: string;
  readonly expiresAtMs: number;
}

class TranslationLruCache {
  private readonly entries = new Map<string, TranslationCacheEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries: number, ttlMs: number) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  get(key: string, nowMs: number): string | undefined {
    if (this.maxEntries <= 0) return undefined;
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAtMs <= nowMs) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.translatedText;
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  set(key: string, translatedText: string, nowMs: number): void {
    if (this.maxEntries <= 0) return;
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, {
      translatedText,
      expiresAtMs: nowMs + this.ttlMs,
    });
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }
}

type GatedTranslationResult =
  | { readonly ok: true; readonly value: UpstreamCallResult }
  | { readonly ok: false; readonly reason: "queue_full" | "aborted" };

interface InFlightTranslationEntry {
  readonly controller: AbortController;
  waiterCount: number;
  readonly promise: Promise<GatedTranslationResult>;
}

function buildTranslationKey(input: {
  readonly mode: ThoughtTranslateMode;
  readonly targetLang: string;
  readonly kind: ThoughtTranslateKind;
  readonly upstreamId: string;
  readonly text: string;
}): string {
  const normalizedText = input.text.replace(/\r\n/g, "\n").trim();
  const textHash = NodeCrypto.createHash("sha256").update(normalizedText, "utf8").digest("hex");
  return JSON.stringify([input.mode, input.targetLang, input.kind, input.upstreamId, textHash]);
}

async function awaitInFlightTranslation(
  inFlight: Map<string | symbol, InFlightTranslationEntry>,
  key: string | symbol,
  entry: InFlightTranslationEntry,
  callerSignal?: AbortSignal,
): Promise<GatedTranslationResult> {
  if (callerSignal?.aborted) {
    return { ok: false, reason: "aborted" };
  }

  entry.waiterCount += 1;

  return await new Promise<GatedTranslationResult>((resolve) => {
    let settled = false;
    const cleanup = () => {
      callerSignal?.removeEventListener("abort", onCallerAbort);
    };
    const onCallerAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      entry.waiterCount -= 1;
      if (entry.waiterCount <= 0) {
        if (inFlight.get(key) === entry) {
          inFlight.delete(key);
        }
        entry.controller.abort();
      }
      resolve({ ok: false, reason: "aborted" });
    };

    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

    void entry.promise.then((result) => {
      if (settled) return;
      settled = true;
      cleanup();
      entry.waiterCount = Math.max(0, entry.waiterCount - 1);
      resolve(result);
    });
  });
}

interface SavedRelaySource {
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey: SettingsSecretValue;
  readonly authMode?: ClaudeCustomApiAuthMode | undefined;
  readonly defaultModel: string;
}

type SavedRelayExtraction =
  | { readonly status: "ok"; readonly source: SavedRelaySource }
  | { readonly status: "wrong_driver" | "unconfigured" };

function firstCustomModelSlug(customModels: ReadonlyArray<CustomModelSetting> | undefined): string {
  if (!customModels) return "";
  for (const entry of customModels) {
    const slug = typeof entry === "string" ? entry.trim() : entry.slug.trim();
    if (slug.length > 0) return slug;
  }
  return "";
}

function extractSavedRelaySource(savedInstance: ProviderInstanceConfig): SavedRelayExtraction {
  if (savedInstance.driver === "customApi") {
    const cfg = Option.getOrUndefined(decodeCustomApiSettings(savedInstance.config));
    if (!cfg) return { status: "unconfigured" };
    const effectiveBaseUrl = resolveEffectiveCustomApiBaseUrl(cfg.protocol, cfg.baseUrl).trim();
    if (effectiveBaseUrl.length === 0) return { status: "unconfigured" };
    return {
      status: "ok",
      source: {
        protocol: cfg.protocol,
        baseUrl: effectiveBaseUrl,
        apiKey: cfg.apiKey,
        defaultModel: firstCustomModelSlug(cfg.customModels),
      },
    };
  }
  if (savedInstance.driver === "codex") {
    const cfg = Option.getOrUndefined(decodeCodexSettings(savedInstance.config));
    if (!cfg || cfg.setupMode === "managed" || cfg.customApiBaseUrl.trim().length === 0) {
      return { status: "unconfigured" };
    }
    return {
      status: "ok",
      source: {
        protocol: "openai-compatible",
        baseUrl: cfg.customApiBaseUrl.trim(),
        apiKey: cfg.customApiKey,
        defaultModel: firstCustomModelSlug(cfg.customModels),
      },
    };
  }
  if (savedInstance.driver === "claudeAgent") {
    const cfg = Option.getOrUndefined(decodeClaudeSettings(savedInstance.config));
    if (!cfg || cfg.customApiBaseUrl.trim().length === 0) {
      return { status: "unconfigured" };
    }
    return {
      status: "ok",
      source: {
        protocol: "anthropic-compatible",
        authMode: cfg.customApiAuthMode,
        baseUrl: cfg.customApiBaseUrl.trim(),
        apiKey: cfg.customApiKey,
        defaultModel: firstCustomModelSlug(cfg.customModels),
      },
    };
  }
  return { status: "wrong_driver" };
}

function allowsEmptyRelayApiKey(baseUrl: string, protocol: CustomApiProtocol): boolean {
  if (protocol === "ollama") return true;
  try {
    return classifyEndpointHost(new URL(baseUrl)).kind === "loopback";
  } catch {
    return false;
  }
}

const resolveStoredRelayApiKey = Effect.fnUntraced(function* (storedKey: SettingsSecretValue) {
  if (!isSecretReference(storedKey)) {
    return { ok: true as const, apiKey: storedKey.trim() };
  }
  const secretResolverOption = yield* Effect.serviceOption(SecretResolver.SecretResolver);
  if (Option.isNone(secretResolverOption)) {
    return {
      ok: false as const,
      message: "Secret resolver is unavailable for the configured provider instance.",
    };
  }
  return yield* requireSettingsSecret(secretResolverOption.value, storedKey).pipe(
    Effect.map((apiKey) => ({ ok: true as const, apiKey: apiKey.trim() })),
    Effect.catch((cause) => Effect.succeed({ ok: false as const, message: cause.message })),
  );
});

interface ResolvedLlmConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly protocol: CustomApiProtocol;
  readonly authMode?: ClaudeCustomApiAuthMode | undefined;
  readonly sourceInstanceId?: string | undefined;
}

type ResolveLlmConfigResult =
  | { readonly ok: true; readonly config: ResolvedLlmConfig }
  | {
      readonly ok: false;
      readonly status: number;
      readonly errorCode: "invalid_request";
      readonly message: string;
    };

function relayAutoDiscoveryPriority(driver: ProviderInstanceConfig["driver"]): number {
  if (driver === "customApi") return 0;
  if (driver === "codex") return 1;
  if (driver === "claudeAgent") return 2;
  return 3;
}

const resolveLlmConfig = Effect.fnUntraced(function* (input: {
  readonly providerInstanceId?: string | undefined;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
}): Effect.fn.Return<ResolveLlmConfigResult> {
  const trimmedBaseUrl = input.baseUrl.trim();
  const trimmedModel = input.model.trim();
  const trimmedApiKey = input.apiKey.trim();
  const needsApiKeyFallback =
    trimmedApiKey.length === 0 || PersonalSyncService.isRedactedSecretPlaceholder(trimmedApiKey);
  const needsBaseUrlFallback = trimmedBaseUrl.length === 0;
  const needsModelFallback = trimmedModel.length === 0;

  if (input.providerInstanceId !== undefined) {
    const settingsServiceOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    if (Option.isNone(settingsServiceOption)) {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_request",
        message: "Provider settings are unavailable to resolve the specified provider instance.",
      };
    }
    const settings = yield* settingsServiceOption.value.getSettings.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const savedInstance = settings?.providerInstances[input.providerInstanceId as never];
    if (!savedInstance) {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_request",
        message: `Provider instance "${input.providerInstanceId}" was not found.`,
      };
    }
    if (!resolveProviderInstanceEnabled(savedInstance)) {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_request",
        message: `Provider instance "${input.providerInstanceId}" is disabled.`,
      };
    }
    const extracted = extractSavedRelaySource(savedInstance);
    if (extracted.status !== "ok") {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_request",
        message:
          extracted.status === "wrong_driver"
            ? `Provider instance "${input.providerInstanceId}" does not support custom API translation.`
            : `Provider instance "${input.providerInstanceId}" has no custom API endpoint configured.`,
      };
    }

    const source = extracted.source;
    if (trimmedBaseUrl.length > 0 && needsApiKeyFallback) {
      const requestedEndpoint = resolveLlmEndpoint(trimmedBaseUrl, source.protocol).endpointUrl;
      const savedEndpoint = resolveLlmEndpoint(source.baseUrl, source.protocol).endpointUrl;
      if (requestedEndpoint !== savedEndpoint) {
        return {
          ok: false,
          status: 400,
          errorCode: "invalid_request",
          message:
            "Cannot override baseUrl when reusing credentials from a saved provider instance.",
        };
      }
    }

    let resolvedKey: string;
    if (!needsApiKeyFallback) {
      resolvedKey = trimmedApiKey;
    } else {
      const secretResult = yield* resolveStoredRelayApiKey(source.apiKey);
      if (!secretResult.ok) {
        return {
          ok: false,
          status: 400,
          errorCode: "invalid_request",
          message: secretResult.message,
        };
      }
      resolvedKey = secretResult.apiKey;
      if (resolvedKey.length === 0 && !allowsEmptyRelayApiKey(source.baseUrl, source.protocol)) {
        return {
          ok: false,
          status: 400,
          errorCode: "invalid_request",
          message: `Provider instance "${input.providerInstanceId}" has no API key configured.`,
        };
      }
    }

    return {
      ok: true,
      config: {
        baseUrl:
          !needsApiKeyFallback && trimmedBaseUrl.length > 0 ? trimmedBaseUrl : source.baseUrl,
        model: trimmedModel.length > 0 ? trimmedModel : source.defaultModel,
        apiKey: resolvedKey,
        protocol: source.protocol,
        ...(source.authMode !== undefined ? { authMode: source.authMode } : {}),
        sourceInstanceId: input.providerInstanceId,
      },
    };
  }

  if (!needsApiKeyFallback && !needsBaseUrlFallback && !needsModelFallback) {
    return {
      ok: true,
      config: {
        baseUrl: trimmedBaseUrl,
        model: trimmedModel,
        apiKey: trimmedApiKey,
        protocol: "openai-compatible",
      },
    };
  }

  let personalSyncBaseUrl = "";
  let personalSyncModel = "";
  let personalSyncApiKey = "";
  const personalSyncOption = yield* Effect.serviceOption(PersonalSyncService.PersonalSyncService);
  if (Option.isSome(personalSyncOption)) {
    const stored = yield* personalSyncOption.value.getThoughtTranslatorCredentials;
    personalSyncBaseUrl = stored.baseUrl.trim();
    personalSyncModel = stored.model.trim();
    personalSyncApiKey = stored.apiKey.trim();
  }

  if (
    needsApiKeyFallback &&
    personalSyncApiKey.length > 0 &&
    (personalSyncBaseUrl.length === 0 ||
      (trimmedBaseUrl.length > 0 &&
        resolveLlmEndpoint(trimmedBaseUrl, "openai-compatible").endpointUrl !==
          resolveLlmEndpoint(personalSyncBaseUrl, "openai-compatible").endpointUrl))
  ) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_request",
      message: "The saved translation API key requires its saved baseUrl.",
    };
  }

  const baseUrlAfterSync = needsBaseUrlFallback ? personalSyncBaseUrl : trimmedBaseUrl;
  const modelAfterSync = needsModelFallback ? personalSyncModel : trimmedModel;
  const apiKeyAfterSync = needsApiKeyFallback ? personalSyncApiKey : trimmedApiKey;

  if (baseUrlAfterSync.length > 0 || apiKeyAfterSync.length > 0) {
    return {
      ok: true,
      config: {
        baseUrl: baseUrlAfterSync,
        model: modelAfterSync,
        apiKey: apiKeyAfterSync,
        protocol: "openai-compatible",
      },
    };
  }

  const settingsServiceOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isSome(settingsServiceOption)) {
    const settings = yield* settingsServiceOption.value.getSettings.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (settings) {
      const candidates = Object.entries(settings.providerInstances)
        .filter(([, instance]) => resolveProviderInstanceEnabled(instance))
        .toSorted(
          ([, left], [, right]) =>
            relayAutoDiscoveryPriority(left.driver) - relayAutoDiscoveryPriority(right.driver),
        );
      for (const [instanceId, instance] of candidates) {
        const extracted = extractSavedRelaySource(instance);
        if (extracted.status !== "ok") continue;
        const source = extracted.source;
        const secretResult = yield* resolveStoredRelayApiKey(source.apiKey);
        if (!secretResult.ok) continue;
        if (
          secretResult.apiKey.length === 0 &&
          !allowsEmptyRelayApiKey(source.baseUrl, source.protocol)
        ) {
          continue;
        }
        return {
          ok: true,
          config: {
            baseUrl: source.baseUrl,
            model: modelAfterSync.length > 0 ? modelAfterSync : source.defaultModel,
            apiKey: secretResult.apiKey,
            protocol: source.protocol,
            ...(source.authMode !== undefined ? { authMode: source.authMode } : {}),
            sourceInstanceId: instanceId,
          },
        };
      }
    }
  }

  return {
    ok: true,
    config: {
      baseUrl: baseUrlAfterSync,
      model: modelAfterSync,
      apiKey: apiKeyAfterSync,
      protocol: "openai-compatible",
    },
  };
});

export function makeThoughtTranslateRoutes(options: ThoughtTranslateRouteOptions = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const dnsLookup = options.dnsLookup ?? lookupEgressAddresses;
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
  const maxQueue = Math.max(0, options.maxQueue ?? DEFAULT_MAX_QUEUE);
  const timeoutMs = Math.max(100, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const diagnoseTimeoutMs = Math.max(100, options.diagnoseTimeoutMs ?? DEFAULT_DIAGNOSE_TIMEOUT_MS);
  const llmChunkLimit = Math.max(100, options.llmChunkLimit ?? DEFAULT_LLM_CHUNK_LIMIT);
  const cacheMaxEntries = Math.max(
    0,
    Math.trunc(options.cacheMaxEntries ?? DEFAULT_CACHE_MAX_ENTRIES),
  );
  const cacheTtlMs = Math.max(1_000, Math.trunc(options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS));
  const now = options.now ?? Date.now;
  const gate = new ConcurrencyGate(maxConcurrency, maxQueue);
  const cache = new TranslationLruCache(cacheMaxEntries, cacheTtlMs);
  const inFlight = new Map<string | symbol, InFlightTranslationEntry>();

  const runDeduplicatedTranslate = (
    cacheKey: string | symbol,
    forceRetry: boolean,
    execute: (sharedSignal: AbortSignal) => Promise<UpstreamCallResult>,
    callerSignal?: AbortSignal,
  ): Promise<GatedTranslationResult> => {
    if (callerSignal?.aborted) {
      return Promise.resolve({ ok: false, reason: "aborted" });
    }
    let entry = forceRetry ? undefined : inFlight.get(cacheKey);
    if (entry === undefined) {
      const controller = new AbortController();
      const created: InFlightTranslationEntry = {
        controller,
        waiterCount: 0,
        promise: gate
          .run(() => execute(controller.signal), controller.signal)
          .then((result) => {
            if (
              typeof cacheKey === "string" &&
              inFlight.get(cacheKey) === created &&
              result.ok &&
              result.value.ok
            ) {
              cache.set(cacheKey, result.value.translatedText, now());
            }
            return result;
          })
          .catch((error: unknown): GatedTranslationResult => ({
            ok: true,
            value: {
              ok: false,
              status: 502,
              errorCode: "upstream_error",
              message: error instanceof Error ? error.message : "Translation request failed.",
            },
          }))
          .finally(() => {
            if (inFlight.get(cacheKey) === created) {
              inFlight.delete(cacheKey);
            }
          }),
      };
      inFlight.set(cacheKey, created);
      entry = created;
    }
    return awaitInFlightTranslation(inFlight, cacheKey, entry, callerSignal);
  };

  const translateRoute = HttpRouter.add(
    "POST",
    "/api/custom/translate",
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* request.json.pipe(Effect.orElseSucceed(() => null));
      const body = Option.getOrNull(decodeTranslation(rawBody));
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
      const forceRetry = body.forceRetry === true;
      const isStreaming = body.isStreaming === true;
      const providerInstanceId =
        readOptionalTrimmedString(body.providerInstanceId) ??
        readOptionalTrimmedString(body.instanceId);
      const rawBaseUrl = typeof body.baseUrl === "string" ? body.baseUrl : "";
      const rawModel = typeof body.model === "string" ? body.model : "";
      const rawApiKey = typeof body.apiKey === "string" ? body.apiKey : "";

      let resolvedLlm: ResolvedLlmConfig = {
        baseUrl: rawBaseUrl,
        model: rawModel,
        apiKey: rawApiKey,
        protocol: "openai-compatible",
      };
      if (mode === "llm") {
        const resolution = yield* resolveLlmConfig({
          providerInstanceId,
          baseUrl: rawBaseUrl,
          model: rawModel,
          apiKey: rawApiKey,
        });
        if (!resolution.ok) {
          return jsonNoStore(
            {
              ok: false,
              mode,
              latencyMs: 0,
              errorCode: resolution.errorCode,
              message: resolution.message,
            },
            resolution.status,
          );
        }
        resolvedLlm = resolution.config;
      }

      const upstreamId =
        mode === "machine"
          ? MACHINE_TRANSLATE_ENDPOINT
          : `${resolvedLlm.protocol}|${resolveLlmEndpoint(resolvedLlm.baseUrl, resolvedLlm.protocol).endpointUrl}|${resolvedLlm.model.trim()}`;
      const cacheKey = buildTranslationKey({
        mode,
        targetLang,
        kind,
        upstreamId,
        text,
      });

      if (forceRetry && !isStreaming) {
        cache.delete(cacheKey);
      }
      const cachedText = isStreaming ? undefined : cache.get(cacheKey, now());
      if (cachedText !== undefined) {
        return jsonNoStore({
          ok: true,
          mode,
          translatedText: cachedText,
          latencyMs: 0,
          cached: true,
        });
      }

      const startedAt = yield* Clock.currentTimeMillis;
      const gated = yield* Effect.promise((signal) =>
        runDeduplicatedTranslate(
          isStreaming ? Symbol() : cacheKey,
          forceRetry,
          (sharedSignal) =>
            mode === "machine"
              ? runMachineTranslate({
                  text,
                  targetLang,
                  fetchImpl,
                  timeoutMs,
                  signal: sharedSignal,
                })
              : runLlmTranslate({
                  text,
                  targetLang,
                  kind,
                  baseUrl: resolvedLlm.baseUrl,
                  model: resolvedLlm.model,
                  apiKey: resolvedLlm.apiKey,
                  protocol: resolvedLlm.protocol,
                  authMode: resolvedLlm.authMode,
                  chunkLimit: llmChunkLimit,
                  fetchImpl,
                  dnsLookup,
                  timeoutMs,
                  signal: sharedSignal,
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
        cached: false,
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
      const body = Option.getOrNull(decodeTranslation(rawBody));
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
      const providerInstanceId =
        readOptionalTrimmedString(body.providerInstanceId) ??
        readOptionalTrimmedString(body.instanceId);
      const rawBaseUrl = typeof body.baseUrl === "string" ? body.baseUrl : "";
      const rawModel = typeof body.model === "string" ? body.model : "";
      const rawApiKey = typeof body.apiKey === "string" ? body.apiKey : "";

      let resolvedLlm: ResolvedLlmConfig = {
        baseUrl: rawBaseUrl,
        model: rawModel,
        apiKey: rawApiKey,
        protocol: "openai-compatible",
      };
      if (mode === "llm") {
        const resolution = yield* resolveLlmConfig({
          providerInstanceId,
          baseUrl: rawBaseUrl,
          model: rawModel,
          apiKey: rawApiKey,
        });
        if (!resolution.ok) {
          return jsonNoStore(
            {
              ok: false,
              mode,
              latencyMs: 0,
              errorCode: resolution.errorCode,
              message: resolution.message,
            },
            resolution.status,
          );
        }
        resolvedLlm = resolution.config;
      }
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
                  baseUrl: resolvedLlm.baseUrl,
                  model: resolvedLlm.model,
                  apiKey: resolvedLlm.apiKey,
                  protocol: resolvedLlm.protocol,
                  authMode: resolvedLlm.authMode,
                  chunkLimit: llmChunkLimit,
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
