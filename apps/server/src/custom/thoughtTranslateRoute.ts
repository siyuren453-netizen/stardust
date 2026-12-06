import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { lookupEgressAddresses } from "../egress.ts";
import { authenticateRawRouteWithScope } from "../http.ts";
import * as Input from "./customInput.ts";
import { resolveLlmConfig, type ResolvedLlmConfig } from "./thoughtTranslateRelay.ts";
import { buildTranslationKey, makeTranslationScheduler } from "./thoughtTranslateScheduler.ts";
import {
  DEFAULT_LLM_CHUNK_LIMIT,
  MACHINE_TRANSLATE_ENDPOINT,
  resolveLlmEndpoint,
  runLlmTranslate,
  runMachineTranslate,
  type DnsLookupFn,
  type ThoughtTranslateKind,
  type ThoughtTranslateMode,
} from "./thoughtTranslateUpstream.ts";

export {
  normalizeLlmEndpointUrl,
  splitTextForTranslate,
  validateUpstreamTargetUrl,
  type DnsLookupFn,
  type ThoughtTranslateKind,
  type ThoughtTranslateMode,
  type UpstreamTargetValidationFailure,
  type UpstreamTargetValidationResult,
} from "./thoughtTranslateUpstream.ts";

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
const DEFAULT_CACHE_MAX_ENTRIES = 512;
const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1_000;
const DEFAULT_TARGET_LANG = "zh-CN";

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
  const { gate, cache, runDeduplicatedTranslate } = makeTranslationScheduler({
    maxConcurrency,
    maxQueue,
    cacheMaxEntries,
    cacheTtlMs,
    now,
  });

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
