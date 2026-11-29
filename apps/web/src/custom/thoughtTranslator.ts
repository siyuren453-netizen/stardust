import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { fetchWebCustomApi } from "./customHttpClient";
import { vialTranslateText } from "./i18n/vialTranslateText";

export type ThoughtTranslatorMode = "off" | "machine" | "llm";
export type ThoughtTranslatorView = "immersive" | "bilingual";
export type ThoughtTranslationKind = "thought" | "title";

export interface ThoughtTranslatorConfig {
  readonly mode: ThoughtTranslatorMode;
  readonly view: ThoughtTranslatorView;
  readonly translateTitles: boolean;
  readonly targetLang: string;
  readonly baseUrl: string;
  readonly model: string;
}

export const THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY = "stardust.custom.thoughtTranslator.v1";
export const THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY = "stardust.custom.thoughtTranslator.secret.v1";

export const DEFAULT_THOUGHT_TRANSLATOR_CONFIG: ThoughtTranslatorConfig = Object.freeze({
  mode: "off",
  view: "bilingual",
  translateTitles: false,
  targetLang: "zh-CN",
  baseUrl: "http://127.0.0.1:11434/v1",
  model: "",
});

const MAX_CACHE_ENTRIES = 300;
const MAX_THOUGHT_TITLE_LENGTH = 240;

const configListeners = new Set<() => void>();
const secretListeners = new Set<() => void>();

let cachedConfig: ThoughtTranslatorConfig | null = null;
let cachedConfigRaw: string | null | undefined;
let cachedApiKey: string | null = null;
let cachedSecretRaw: string | null | undefined;
let storageListenerAttached = false;

interface InFlightTranslation {
  promise: Promise<ThoughtTranslationResult>;
  readonly controller: AbortController;
  activeWaiters: number;
}

const translationCache = new Map<string, string>();
const inFlightTranslations = new Map<string, InFlightTranslation>();

function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function waitForInFlightTranslation(
  cacheKey: string,
  entry: InFlightTranslation,
  signal: AbortSignal | undefined,
): Promise<ThoughtTranslationResult> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  entry.activeWaiters += 1;

  return new Promise<ThoughtTranslationResult>((resolve, reject) => {
    let settled = false;

    const detachWaiter = (): boolean => {
      if (settled) return false;
      settled = true;
      if (signal) {
        signal.removeEventListener("abort", handleAbort);
      }
      entry.activeWaiters = Math.max(0, entry.activeWaiters - 1);
      return true;
    };

    const handleAbort = () => {
      if (!detachWaiter()) return;
      if (entry.activeWaiters === 0) {
        if (inFlightTranslations.get(cacheKey) === entry) {
          inFlightTranslations.delete(cacheKey);
        }
        entry.controller.abort();
      }
      reject(createAbortError());
    };

    if (signal) {
      signal.addEventListener("abort", handleAbort, { once: true });
    }

    void entry.promise.then(
      (result) => {
        if (!detachWaiter()) return;
        resolve(result);
      },
      (error) => {
        if (!detachWaiter()) return;
        reject(error);
      },
    );
  });
}

function readStorageItem(key: string): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageItem(key: string, value: string): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function removeStorageItem(key: string): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function normalizeMode(value: unknown): ThoughtTranslatorMode {
  if (value === "machine" || value === "llm" || value === "off") return value;
  return DEFAULT_THOUGHT_TRANSLATOR_CONFIG.mode;
}

function normalizeView(value: unknown): ThoughtTranslatorView {
  if (value === "immersive" || value === "bilingual") return value;
  return DEFAULT_THOUGHT_TRANSLATOR_CONFIG.view;
}

function normalizeString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function parseThoughtTranslatorConfig(raw: string | null): ThoughtTranslatorConfig {
  if (raw === null || raw.trim().length === 0) {
    return DEFAULT_THOUGHT_TRANSLATOR_CONFIG;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_THOUGHT_TRANSLATOR_CONFIG;
    }
    const record = parsed as Record<string, unknown>;
    const targetLang = normalizeString(
      record.targetLang,
      DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang,
    );
    return Object.freeze({
      mode: normalizeMode(record.mode),
      view: normalizeView(record.view),
      translateTitles:
        typeof record.translateTitles === "boolean"
          ? record.translateTitles
          : DEFAULT_THOUGHT_TRANSLATOR_CONFIG.translateTitles,
      targetLang: targetLang.length > 0 ? targetLang : DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang,
      baseUrl: normalizeString(record.baseUrl, DEFAULT_THOUGHT_TRANSLATOR_CONFIG.baseUrl),
      model: normalizeString(record.model, DEFAULT_THOUGHT_TRANSLATOR_CONFIG.model),
    });
  } catch {
    return DEFAULT_THOUGHT_TRANSLATOR_CONFIG;
  }
}

function parseThoughtTranslatorSecret(raw: string | null): string {
  if (raw === null || raw.trim().length === 0) return "";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const apiKey = (parsed as Record<string, unknown>).apiKey;
      return typeof apiKey === "string" ? apiKey : "";
    }
    return typeof parsed === "string" ? parsed : "";
  } catch {
    return "";
  }
}

function emitConfigChange(): void {
  for (const listener of configListeners) {
    listener();
  }
}

function emitSecretChange(): void {
  for (const listener of secretListeners) {
    listener();
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key === null || event.key === THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY) {
    const nextRaw =
      event.key === null ? readStorageItem(THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY) : event.newValue;
    if (nextRaw !== cachedConfigRaw || cachedConfig === null) {
      cachedConfigRaw = nextRaw;
      cachedConfig = parseThoughtTranslatorConfig(nextRaw);
      emitConfigChange();
    }
  }
  if (event.key === null || event.key === THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY) {
    const nextRaw =
      event.key === null ? readStorageItem(THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY) : event.newValue;
    if (nextRaw !== cachedSecretRaw || cachedApiKey === null) {
      cachedSecretRaw = nextRaw;
      cachedApiKey = parseThoughtTranslatorSecret(nextRaw);
      emitSecretChange();
    }
  }
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") return;
  window.addEventListener("storage", handleStorageEvent);
  storageListenerAttached = true;
}

export function getThoughtTranslatorConfigSnapshot(): ThoughtTranslatorConfig {
  if (cachedConfig !== null) return cachedConfig;
  const raw = readStorageItem(THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY);
  cachedConfigRaw = raw;
  cachedConfig = parseThoughtTranslatorConfig(raw);
  return cachedConfig;
}

function subscribeThoughtTranslatorConfig(listener: () => void): () => void {
  ensureStorageListener();
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

export function useThoughtTranslatorConfig(): ThoughtTranslatorConfig {
  return useSyncExternalStore(
    subscribeThoughtTranslatorConfig,
    getThoughtTranslatorConfigSnapshot,
    () => DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
  );
}

export function updateThoughtTranslatorConfig(
  patch: Partial<ThoughtTranslatorConfig>,
): ThoughtTranslatorConfig {
  const current = getThoughtTranslatorConfigSnapshot();
  const next: ThoughtTranslatorConfig = Object.freeze({
    mode: patch.mode !== undefined ? normalizeMode(patch.mode) : current.mode,
    view: patch.view !== undefined ? normalizeView(patch.view) : current.view,
    translateTitles:
      patch.translateTitles !== undefined
        ? Boolean(patch.translateTitles)
        : current.translateTitles,
    targetLang:
      patch.targetLang !== undefined
        ? normalizeString(patch.targetLang, DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang) ||
          DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang
        : current.targetLang,
    baseUrl: patch.baseUrl !== undefined ? patch.baseUrl.trim() : current.baseUrl,
    model: patch.model !== undefined ? patch.model.trim() : current.model,
  });

  if (
    next.mode === current.mode &&
    next.view === current.view &&
    next.translateTitles === current.translateTitles &&
    next.targetLang === current.targetLang &&
    next.baseUrl === current.baseUrl &&
    next.model === current.model
  ) {
    return current;
  }

  // Persist strictly non-secret fields; API keys live only in THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY.
  const serialized = JSON.stringify({
    mode: next.mode,
    view: next.view,
    translateTitles: next.translateTitles,
    targetLang: next.targetLang,
    baseUrl: next.baseUrl,
    model: next.model,
  });
  cachedConfig = next;
  if (writeStorageItem(THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY, serialized)) {
    cachedConfigRaw = serialized;
  }
  emitConfigChange();
  return next;
}

export function getThoughtTranslatorApiKey(): string {
  if (cachedApiKey !== null) return cachedApiKey;
  const raw = readStorageItem(THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY);
  cachedSecretRaw = raw;
  cachedApiKey = parseThoughtTranslatorSecret(raw);
  return cachedApiKey;
}

function subscribeThoughtTranslatorApiKey(listener: () => void): () => void {
  ensureStorageListener();
  secretListeners.add(listener);
  return () => {
    secretListeners.delete(listener);
  };
}

export function useThoughtTranslatorApiKey(): string {
  return useSyncExternalStore(
    subscribeThoughtTranslatorApiKey,
    getThoughtTranslatorApiKey,
    () => "",
  );
}

export function setThoughtTranslatorApiKey(apiKey: string): string {
  const normalized = apiKey.trim();
  if (cachedApiKey === normalized) return normalized;
  cachedApiKey = normalized;
  if (normalized.length === 0) {
    if (removeStorageItem(THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY)) {
      cachedSecretRaw = null;
    }
  } else {
    const serialized = JSON.stringify({ apiKey: normalized });
    if (writeStorageItem(THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY, serialized)) {
      cachedSecretRaw = serialized;
    }
  }
  emitSecretChange();
  return normalized;
}

export function reloadThoughtTranslatorConfigFromStorage(): ThoughtTranslatorConfig {
  const raw = readStorageItem(THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY);
  cachedConfigRaw = raw;
  cachedConfig = parseThoughtTranslatorConfig(raw);
  emitConfigChange();
  return cachedConfig;
}

function hashText(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

export function buildThoughtTranslationCacheKey(input: {
  readonly config: ThoughtTranslatorConfig;
  readonly text: string;
  readonly kind: ThoughtTranslationKind;
}): string {
  const providerIdentity =
    input.config.mode === "llm" ? `${input.config.baseUrl}|${input.config.model}` : "machine";
  return `${input.config.mode}|${input.config.targetLang}|${providerIdentity}|${input.kind}|${hashText(input.text)}`;
}

export function getCachedThoughtTranslation(cacheKey: string): string | null {
  return translationCache.get(cacheKey) ?? null;
}

function storeCachedThoughtTranslation(cacheKey: string, translatedText: string): void {
  if (translationCache.has(cacheKey)) {
    translationCache.delete(cacheKey);
  }
  translationCache.set(cacheKey, translatedText);
  if (translationCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = translationCache.keys().next().value;
    if (oldestKey !== undefined) {
      translationCache.delete(oldestKey);
    }
  }
}

function clearThoughtTranslationCache(): void {
  translationCache.clear();
  for (const entry of inFlightTranslations.values()) {
    entry.controller.abort();
  }
  inFlightTranslations.clear();
}

function sliceWithoutSplittingSurrogatePair(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  const lastCodeUnit = text.charCodeAt(maxLength - 1);
  const end = lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff ? maxLength - 1 : maxLength;
  return text.slice(0, end).trimEnd();
}

export function normalizeThoughtTitleSource(sourceText: string): string {
  const collapsed = sourceText.trim().replace(/\s+/g, " ");
  if (collapsed.length === 0) {
    return "";
  }
  return sliceWithoutSplittingSurrogatePair(collapsed, MAX_THOUGHT_TITLE_LENGTH);
}

export function shouldTranslateThoughtTitle(input: {
  readonly config: ThoughtTranslatorConfig;
  readonly sourceText: string;
  readonly isStreaming?: boolean | undefined;
}): boolean {
  if (input.isStreaming) {
    return false;
  }
  if (input.config.mode === "off" || !input.config.translateTitles) {
    return false;
  }
  const titleText = normalizeThoughtTitleSource(input.sourceText);
  return titleText.length > 0 && /[A-Za-z]{3,}/.test(titleText);
}

export type ThoughtTranslationResult =
  | { readonly ok: true; readonly translatedText: string; readonly fromCache: boolean }
  | { readonly ok: false; readonly skipped?: boolean | undefined; readonly error: string };

export interface ThoughtDiagnoseResult {
  readonly ok: boolean;
  readonly mode: "machine" | "llm";
  readonly latencyMs: number;
  readonly statusCode?: number | undefined;
  readonly target?: string | undefined;
  readonly sample?: string | undefined;
  readonly errorCode?: string | undefined;
  readonly message: string;
}

export async function requestThoughtTranslation(input: {
  readonly text: string;
  readonly kind?: ThoughtTranslationKind | undefined;
  readonly isStreaming?: boolean | undefined;
  readonly forceRetry?: boolean | undefined;
  readonly config?: ThoughtTranslatorConfig | undefined;
  readonly apiKey?: string | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<ThoughtTranslationResult> {
  if (input.signal?.aborted) {
    throw createAbortError();
  }

  const config = input.config ?? getThoughtTranslatorConfigSnapshot();
  if (config.mode === "off") {
    return {
      ok: false,
      skipped: true,
      error: vialTranslateText("Thought translation is turned off."),
    };
  }

  if (input.isStreaming && !input.forceRetry) {
    return {
      ok: false,
      skipped: true,
      error: vialTranslateText("Waiting for thought to finish..."),
    };
  }

  const kind = input.kind ?? "thought";
  const text = kind === "title" ? normalizeThoughtTitleSource(input.text) : input.text.trim();
  if (text.length === 0) {
    return { ok: false, skipped: true, error: vialTranslateText("Nothing to translate.") };
  }

  const cacheKey = buildThoughtTranslationCacheKey({ config, text, kind });

  if (input.forceRetry) {
    translationCache.delete(cacheKey);
  } else {
    const cached = getCachedThoughtTranslation(cacheKey);
    if (cached !== null) {
      return { ok: true, translatedText: cached, fromCache: true };
    }
    const pending = inFlightTranslations.get(cacheKey);
    if (pending && !pending.controller.signal.aborted) {
      return waitForInFlightTranslation(cacheKey, pending, input.signal);
    }
  }

  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const apiKey = input.apiKey ?? getThoughtTranslatorApiKey();
  const controller = new AbortController();
  const entry: InFlightTranslation = {
    promise: Promise.resolve({ ok: false, error: "" }),
    controller,
    activeWaiters: 0,
  };

  const requestPromise: Promise<ThoughtTranslationResult> = (async () => {
    try {
      const response = await fetchWebCustomApi("/api/custom/translate", {
        method: "POST",
        environmentId: input.environmentId,
        fetchImpl,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          mode: config.mode,
          text,
          targetLang: config.targetLang,
          kind,
          ...(config.mode === "llm"
            ? {
                baseUrl: config.baseUrl,
                model: config.model,
                ...(apiKey.length > 0 ? { apiKey } : {}),
              }
            : {}),
        }),
      });

      const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (!response.ok || !payload || payload.ok !== true) {
        const message =
          payload && typeof payload.message === "string" && payload.message.trim().length > 0
            ? payload.message
            : `HTTP ${response.status}`;
        return { ok: false, error: message };
      }

      const translatedText =
        typeof payload.translatedText === "string" ? payload.translatedText.trim() : "";
      if (translatedText.length === 0) {
        return { ok: false, error: vialTranslateText("Empty translation returned.") };
      }

      storeCachedThoughtTranslation(cacheKey, translatedText);
      return { ok: true, translatedText, fromCache: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : vialTranslateText("Network error.");
      return { ok: false, error: message };
    } finally {
      if (inFlightTranslations.get(cacheKey) === entry) {
        inFlightTranslations.delete(cacheKey);
      }
    }
  })();

  entry.promise = requestPromise;

  if (!input.forceRetry) {
    inFlightTranslations.set(cacheKey, entry);
  }
  return waitForInFlightTranslation(cacheKey, entry, input.signal);
}

export async function diagnoseThoughtTranslator(input: {
  readonly config?: ThoughtTranslatorConfig | undefined;
  readonly apiKey?: string | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<ThoughtDiagnoseResult> {
  const config = input.config ?? getThoughtTranslatorConfigSnapshot();
  const mode: "machine" | "llm" = config.mode === "llm" ? "llm" : "machine";
  const apiKey = input.apiKey ?? getThoughtTranslatorApiKey();
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const startedAt = Date.now();

  try {
    const response = await fetchWebCustomApi("/api/custom/translate/diagnose", {
      method: "POST",
      environmentId: input.environmentId,
      fetchImpl,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
      body: JSON.stringify({
        mode,
        targetLang: config.targetLang,
        ...(mode === "llm"
          ? {
              baseUrl: config.baseUrl,
              model: config.model,
              ...(apiKey.length > 0 ? { apiKey } : {}),
            }
          : {}),
      }),
    });

    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const latencyMs =
      payload && typeof payload.latencyMs === "number" && Number.isFinite(payload.latencyMs)
        ? Math.max(0, Math.round(payload.latencyMs))
        : Math.max(0, Date.now() - startedAt);

    if (!payload) {
      return {
        ok: false,
        mode,
        latencyMs,
        statusCode: response.status,
        errorCode: "invalid_response",
        message: `HTTP ${response.status}`,
      };
    }

    return {
      ok: payload.ok === true && response.ok,
      mode: payload.mode === "llm" ? "llm" : mode,
      latencyMs,
      statusCode: typeof payload.statusCode === "number" ? payload.statusCode : response.status,
      target: typeof payload.target === "string" ? payload.target : undefined,
      sample: typeof payload.sample === "string" ? payload.sample : undefined,
      errorCode: typeof payload.errorCode === "string" ? payload.errorCode : undefined,
      message:
        typeof payload.message === "string" && payload.message.trim().length > 0
          ? payload.message
          : response.ok
            ? vialTranslateText("Translation endpoint reachable.")
            : `HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      ok: false,
      mode,
      latencyMs: Math.max(0, Date.now() - startedAt),
      errorCode: "network_error",
      message: error instanceof Error ? error.message : vialTranslateText("Network error."),
    };
  }
}

export type SourcePathSpan =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "path";
      readonly raw: string;
      readonly path: string;
      readonly line: number | null;
      readonly endLine: number | null;
      readonly column: number | null;
    };

// Longer extensions come before shared prefixes (e.g. tsx before ts) so regex matching stays greedy.
const SOURCE_FILE_EXTENSIONS =
  "tsx|ts|jsx|js|mjs|cjs|json|scss|css|less|html|mdx|md|py|rs|go|java|kt|swift|cpp|cc|c|hpp|h|yaml|yml|toml|sh|ps1|sql|vue|svelte|xml|prisma|graphql|txt";

const SOURCE_PATH_REGEX = new RegExp(
  String.raw`(?:(?:\.{1,2}\/)?(?:[A-Za-z0-9_@.-]+\/)+[A-Za-z0-9_.-]+\.(?:${SOURCE_FILE_EXTENSIONS})(?![A-Za-z0-9_])(?:#L\d+(?:-L?\d+)?|:\d+(?:-\d+|:\d+)?)?|[A-Za-z0-9_.-]+\.(?:${SOURCE_FILE_EXTENSIONS})(?![A-Za-z0-9_])(?:#L\d+(?:-L?\d+)?|:\d+(?:-\d+|:\d+)?))`,
  "g",
);

function isInsideUrlPrefix(text: string, index: number): boolean {
  const prefix = text.slice(Math.max(0, index - 16), index);
  return /(?:https?|wss?|file|ftp):\/\/[^\s]*$/i.test(prefix);
}

function parseLineAnchor(anchor: string): {
  readonly line: number | null;
  readonly endLine: number | null;
  readonly column: number | null;
} {
  if (anchor.length === 0) {
    return { line: null, endLine: null, column: null };
  }
  const hashMatch = /^#L(\d+)(?:-L?(\d+))?$/i.exec(anchor);
  if (hashMatch) {
    const line = Number(hashMatch[1]);
    const endLine = hashMatch[2] ? Number(hashMatch[2]) : null;
    return {
      line: line > 0 ? line : null,
      endLine: endLine !== null && endLine > 0 ? endLine : null,
      column: null,
    };
  }
  const colonRange = /^:(\d+)-(\d+)$/.exec(anchor);
  if (colonRange) {
    const line = Number(colonRange[1]);
    const endLine = Number(colonRange[2]);
    return {
      line: line > 0 ? line : null,
      endLine: endLine > 0 ? endLine : null,
      column: null,
    };
  }
  const colonCol = /^:(\d+)(?::(\d+))?$/.exec(anchor);
  if (colonCol) {
    const line = Number(colonCol[1]);
    const column = colonCol[2] ? Number(colonCol[2]) : null;
    return {
      line: line > 0 ? line : null,
      endLine: null,
      column: column !== null && column > 0 ? column : null,
    };
  }
  return { line: null, endLine: null, column: null };
}

export function parseSourcePathSpans(text: string): readonly SourcePathSpan[] {
  if (text.length === 0) return [];
  const spans: SourcePathSpan[] = [];
  let cursor = 0;

  for (const match of text.matchAll(SOURCE_PATH_REGEX)) {
    const raw = match[0];
    const index = match.index;
    if (index === undefined) continue;

    // Avoid matching mid-identifier tokens or URLs.
    const prevChar = index > 0 ? text[index - 1] : "";
    if (prevChar && /[A-Za-z0-9_:]/.test(prevChar)) {
      continue;
    }
    if (isInsideUrlPrefix(text, index)) {
      continue;
    }

    const anchorMatch = /(#L\d+(?:-L?\d+)?|:\d+(?:-\d+|:\d+)?)$/i.exec(raw);
    const anchor = anchorMatch ? anchorMatch[1]! : "";
    const filePath = anchor.length > 0 ? raw.slice(0, raw.length - anchor.length) : raw;

    if (index > cursor) {
      spans.push({ kind: "text", text: text.slice(cursor, index) });
    }
    const parsedAnchor = parseLineAnchor(anchor);
    spans.push({
      kind: "path",
      raw,
      path: filePath,
      line: parsedAnchor.line,
      endLine: parsedAnchor.endLine,
      column: parsedAnchor.column,
    });
    cursor = index + raw.length;
  }

  if (cursor < text.length) {
    spans.push({ kind: "text", text: text.slice(cursor) });
  }

  return spans;
}

export function extractUniqueSourcePaths(
  text: string,
): readonly Extract<SourcePathSpan, { readonly kind: "path" }>[] {
  const seen = new Set<string>();
  const unique: Array<Extract<SourcePathSpan, { readonly kind: "path" }>> = [];
  for (const span of parseSourcePathSpans(text)) {
    if (span.kind !== "path") continue;
    const key = `${span.path}:${span.line ?? ""}:${span.endLine ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(span);
  }
  return unique;
}

export function __resetThoughtTranslatorStateForTests(): void {
  cachedConfig = null;
  cachedConfigRaw = undefined;
  cachedApiKey = null;
  cachedSecretRaw = undefined;
  clearThoughtTranslationCache();
}
