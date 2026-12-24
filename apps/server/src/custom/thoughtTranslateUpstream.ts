import { type ClaudeCustomApiAuthMode, type CustomApiProtocol } from "@t3tools/contracts";

import {
  checkEndpointDns,
  classifyEndpointHost,
  lookupEgressAddresses,
  type CheckEndpointDnsOptions,
  type EgressDnsLookup,
} from "../egress.ts";

export type ThoughtTranslateMode = "machine" | "llm";
export type ThoughtTranslateKind = "thought" | "title";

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

const MACHINE_CHUNK_LIMIT = 1_400;
export const DEFAULT_LLM_CHUNK_LIMIT = 12_000;
export const MACHINE_TRANSLATE_ENDPOINT = "https://translate.googleapis.com/translate_a/single";
const ANTHROPIC_API_VERSION = "2023-06-01";
const DEFAULT_ANTHROPIC_MAX_TOKENS = 8_192;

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

export function resolveLlmEndpoint(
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

export type UpstreamCallResult = UpstreamCallSuccess | UpstreamCallFailure;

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
      void response.body?.cancel().catch(() => {});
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

export async function runMachineTranslate(input: {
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
      void fetched.response.body?.cancel().catch(() => {});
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

export async function runLlmTranslate(input: {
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
      void fetched.response.body?.cancel().catch(() => {});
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
