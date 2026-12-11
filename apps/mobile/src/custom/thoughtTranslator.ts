/* oxlint-disable t3code/no-untranslated-copy -- custom mobile thought translator service intentionally uses concise Chinese status and error copy */
import {
  type ThoughtTranslatorConfig,
  type ThoughtTranslatorMode,
  type ThoughtTranslatorView,
  type ThoughtTranslationKind,
  DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
} from "@t3tools/shared/custom/custom-streams";
export {
  type ThoughtTranslatorConfig,
  type ThoughtTranslatorMode,
  type ThoughtTranslatorView,
  type ThoughtTranslationKind,
  DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
} from "@t3tools/shared/custom/custom-streams";
import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";

export interface ThoughtTranslatorStorageAdapter {
  readonly read: () => Promise<string | null> | string | null;
  readonly write: (serialized: string) => Promise<void> | void;
}

export const THOUGHT_TRANSLATOR_STORAGE_FILE = "mobile-thought-translator.json";

/**
 * Matches the server route registered in `apps/server/src/custom/thoughtTranslateRoute.ts`.
 * Callers may still override via `endpointPath` if a custom proxy mounts another path.
 */
export const DEFAULT_THOUGHT_TRANSLATE_ENDPOINT = "/api/custom/translate";
export const DEFAULT_THOUGHT_DIAGNOSE_ENDPOINT = "/api/custom/translate/diagnose";

const MAX_CACHE_ENTRIES = 300;
const MAX_THOUGHT_TITLE_LENGTH = 240;
export const MAX_CONCURRENT_THOUGHT_TRANSLATIONS = 3;

const configListeners = new Set<() => void>();
const apiKeyListeners = new Set<() => void>();
const serverHasApiKeyListeners = new Set<() => void>();
const cacheListeners = new Set<() => void>();
let currentConfig: ThoughtTranslatorConfig = DEFAULT_THOUGHT_TRANSLATOR_CONFIG;
let currentApiKey = "";
let serverHasApiKey = false;
let storageAdapter: ThoughtTranslatorStorageAdapter | null = null;
let hydrated = false;
let hasLocalMutation = false;
let hydratePromise: Promise<ThoughtTranslatorConfig> | null = null;
let persistChain: Promise<void> = Promise.resolve();

interface InFlightTranslationEntry {
  readonly controller: AbortController;
  readonly promise: Promise<ThoughtTranslationResult>;
  waiters: number;
  settled: boolean;
}

interface QueuedTranslationSlot {
  readonly signal: AbortSignal;
  readonly resolve: (acquired: boolean) => void;
  readonly onAbort: () => void;
}

const translationCache = new Map<string, string>();
const inFlightTranslations = new Map<string, InFlightTranslationEntry>();
let activeTranslationRequests = 0;
let translationQueueGeneration = 0;
const queuedTranslationSlots: QueuedTranslationSlot[] = [];

function readAbortErrorMessage(signal: AbortSignal): string {
  const reason: unknown = signal.reason;
  if (reason instanceof Error && reason.message.trim().length > 0) {
    return reason.message;
  }
  if (typeof reason === "string" && reason.trim().length > 0) {
    return reason;
  }
  return "请求已取消。";
}

function acquireTranslationSlot(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(false);
  }
  if (activeTranslationRequests < MAX_CONCURRENT_THOUGHT_TRANSLATIONS) {
    activeTranslationRequests += 1;
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      const index = queuedTranslationSlots.indexOf(slot);
      if (index !== -1) {
        queuedTranslationSlots.splice(index, 1);
      }
      resolve(false);
    };
    const slot: QueuedTranslationSlot = { signal, resolve, onAbort };
    queuedTranslationSlots.push(slot);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function releaseTranslationSlot(generation: number): void {
  if (generation !== translationQueueGeneration) {
    return;
  }
  activeTranslationRequests = Math.max(0, activeTranslationRequests - 1);
  while (
    activeTranslationRequests < MAX_CONCURRENT_THOUGHT_TRANSLATIONS &&
    queuedTranslationSlots.length > 0
  ) {
    const next = queuedTranslationSlots.shift()!;
    next.signal.removeEventListener("abort", next.onAbort);
    if (next.signal.aborted) {
      next.resolve(false);
      continue;
    }
    activeTranslationRequests += 1;
    next.resolve(true);
  }
}

function awaitSharedTranslation(
  entry: InFlightTranslationEntry,
  fallbackText: string,
  signal: AbortSignal | undefined,
): Promise<ThoughtTranslationResult> {
  if (signal?.aborted) {
    return Promise.resolve({
      ok: false,
      fallbackText,
      error: readAbortErrorMessage(signal),
    });
  }
  entry.waiters += 1;
  if (!signal) {
    return entry.promise.finally(() => {
      entry.waiters = Math.max(0, entry.waiters - 1);
    });
  }
  return new Promise<ThoughtTranslationResult>((resolve) => {
    let completed = false;
    const onAbort = () => {
      if (completed) return;
      completed = true;
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (!entry.settled && entry.waiters === 0) {
        entry.controller.abort(signal.reason);
      }
      resolve({
        ok: false,
        fallbackText,
        error: readAbortErrorMessage(signal),
      });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    void entry.promise.then((result) => {
      if (completed) return;
      completed = true;
      signal.removeEventListener("abort", onAbort);
      entry.waiters = Math.max(0, entry.waiters - 1);
      resolve(result);
    });
  });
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

function emitConfigChange(): void {
  for (const listener of configListeners) {
    listener();
  }
}

function emitApiKeyChange(): void {
  for (const listener of apiKeyListeners) {
    listener();
  }
}

function emitServerHasApiKeyChange(): void {
  for (const listener of serverHasApiKeyListeners) {
    listener();
  }
}

function emitCacheChange(): void {
  for (const listener of cacheListeners) {
    listener();
  }
}

export function serializeThoughtTranslatorConfig(config: ThoughtTranslatorConfig): string {
  return JSON.stringify({
    version: 1,
    mode: config.mode,
    view: config.view,
    translateTitles: config.translateTitles,
    targetLang: config.targetLang,
    baseUrl: config.baseUrl,
    model: config.model,
  });
}

export function parseThoughtTranslatorConfigJson(
  raw: string | null,
): ThoughtTranslatorConfig | null {
  if (raw === null || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const root = parsed as Record<string, unknown>;
    const source =
      typeof root.config === "object" && root.config !== null && !Array.isArray(root.config)
        ? (root.config as Record<string, unknown>)
        : root;

    const targetLang =
      normalizeString(source.targetLang, DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang) ||
      DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang;

    return Object.freeze({
      mode: normalizeMode(source.mode),
      view: normalizeView(source.view),
      translateTitles:
        typeof source.translateTitles === "boolean"
          ? source.translateTitles
          : DEFAULT_THOUGHT_TRANSLATOR_CONFIG.translateTitles,
      targetLang,
      baseUrl: normalizeString(source.baseUrl, DEFAULT_THOUGHT_TRANSLATOR_CONFIG.baseUrl),
      model: normalizeString(source.model, DEFAULT_THOUGHT_TRANSLATOR_CONFIG.model),
    });
  } catch {
    return null;
  }
}

async function resolveDefaultFileStorage(): Promise<ThoughtTranslatorStorageAdapter | null> {
  try {
    const { File, Paths } = await import("expo-file-system");
    const targetFile = new File(Paths.document, THOUGHT_TRANSLATOR_STORAGE_FILE);
    return {
      read: async () => {
        if (!targetFile.exists) return null;
        return await targetFile.text();
      },
      write: async (serialized: string) => {
        targetFile.create({ intermediates: true, overwrite: true });
        await targetFile.write(serialized);
      },
    };
  } catch {
    return null;
  }
}

function enqueuePersistConfig(config: ThoughtTranslatorConfig): Promise<void> {
  const serialized = serializeThoughtTranslatorConfig(config);
  const pinnedAdapter = storageAdapter;
  const runWrite = async (): Promise<void> => {
    const resolved = pinnedAdapter ?? (await resolveDefaultFileStorage());
    if (!resolved) return;
    await resolved.write(serialized);
  };
  persistChain = persistChain
    .catch(() => undefined)
    .then(runWrite)
    .catch(() => undefined);
  return persistChain;
}

export function configureThoughtTranslatorStorage(
  adapter: ThoughtTranslatorStorageAdapter | null,
): void {
  storageAdapter = adapter;
  hydrated = false;
  hydratePromise = null;
}

export async function hydrateThoughtTranslatorConfig(): Promise<ThoughtTranslatorConfig> {
  if (hydrated) return currentConfig;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const adapter = storageAdapter ?? (await resolveDefaultFileStorage());
      const raw = adapter ? await adapter.read() : null;
      const parsed = parseThoughtTranslatorConfigJson(raw);
      if (parsed !== null && !hasLocalMutation) {
        currentConfig = parsed;
        emitConfigChange();
      }
    } catch {
      // Keep default in-memory config usable when local disk storage is unavailable.
    }
    hydrated = true;
    hydratePromise = null;
    return currentConfig;
  })();
  return hydratePromise;
}

export async function flushThoughtTranslatorPersistence(): Promise<void> {
  await persistChain;
}

export function getThoughtTranslatorConfigSnapshot(): ThoughtTranslatorConfig {
  return currentConfig;
}

function subscribeThoughtTranslatorConfig(listener: () => void): () => void {
  configListeners.add(listener);
  if (!hydrated && !hydratePromise) {
    void hydrateThoughtTranslatorConfig();
  }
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
  const next: ThoughtTranslatorConfig = Object.freeze({
    mode: patch.mode !== undefined ? normalizeMode(patch.mode) : currentConfig.mode,
    view: patch.view !== undefined ? normalizeView(patch.view) : currentConfig.view,
    translateTitles:
      patch.translateTitles !== undefined
        ? Boolean(patch.translateTitles)
        : currentConfig.translateTitles,
    targetLang:
      patch.targetLang !== undefined
        ? normalizeString(patch.targetLang, DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang) ||
          DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang
        : currentConfig.targetLang,
    baseUrl: patch.baseUrl !== undefined ? patch.baseUrl.trim() : currentConfig.baseUrl,
    model: patch.model !== undefined ? patch.model.trim() : currentConfig.model,
  });

  if (
    next.mode === currentConfig.mode &&
    next.view === currentConfig.view &&
    next.translateTitles === currentConfig.translateTitles &&
    next.targetLang === currentConfig.targetLang &&
    next.baseUrl === currentConfig.baseUrl &&
    next.model === currentConfig.model
  ) {
    return currentConfig;
  }

  hasLocalMutation = true;
  currentConfig = next;
  void enqueuePersistConfig(next);
  emitConfigChange();
  return next;
}

export function getThoughtTranslatorApiKey(): string {
  return currentApiKey;
}

function subscribeThoughtTranslatorApiKey(listener: () => void): () => void {
  apiKeyListeners.add(listener);
  return () => {
    apiKeyListeners.delete(listener);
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
  if (normalized === currentApiKey) {
    return currentApiKey;
  }
  currentApiKey = normalized;
  emitApiKeyChange();
  return currentApiKey;
}

export function getThoughtTranslatorServerHasApiKey(): boolean {
  return serverHasApiKey;
}

function subscribeThoughtTranslatorServerHasApiKey(listener: () => void): () => void {
  serverHasApiKeyListeners.add(listener);
  return () => {
    serverHasApiKeyListeners.delete(listener);
  };
}

export function useThoughtTranslatorServerHasApiKey(): boolean {
  return useSyncExternalStore(
    subscribeThoughtTranslatorServerHasApiKey,
    getThoughtTranslatorServerHasApiKey,
    () => false,
  );
}

export function setThoughtTranslatorServerHasApiKey(next: boolean): boolean {
  const normalized = Boolean(next);
  if (normalized === serverHasApiKey) {
    return serverHasApiKey;
  }
  serverHasApiKey = normalized;
  emitServerHasApiKeyChange();
  return serverHasApiKey;
}

export function hasLocalThoughtTranslatorMutation(): boolean {
  return hasLocalMutation;
}

export function applySyncedThoughtTranslatorState(remote: {
  readonly mode?: ThoughtTranslatorMode | undefined;
  readonly view?: ThoughtTranslatorView | undefined;
  readonly translateTitles?: boolean | undefined;
  readonly targetLang?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly hasApiKey?: boolean | undefined;
}): ThoughtTranslatorConfig {
  if (remote.hasApiKey !== undefined) {
    setThoughtTranslatorServerHasApiKey(remote.hasApiKey);
  }
  const next: ThoughtTranslatorConfig = Object.freeze({
    mode: remote.mode !== undefined ? normalizeMode(remote.mode) : currentConfig.mode,
    view: remote.view !== undefined ? normalizeView(remote.view) : currentConfig.view,
    translateTitles:
      remote.translateTitles !== undefined
        ? Boolean(remote.translateTitles)
        : currentConfig.translateTitles,
    targetLang:
      remote.targetLang !== undefined
        ? normalizeString(remote.targetLang, DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang) ||
          DEFAULT_THOUGHT_TRANSLATOR_CONFIG.targetLang
        : currentConfig.targetLang,
    baseUrl: remote.baseUrl !== undefined ? remote.baseUrl.trim() : currentConfig.baseUrl,
    model: remote.model !== undefined ? remote.model.trim() : currentConfig.model,
  });

  if (
    next.mode === currentConfig.mode &&
    next.view === currentConfig.view &&
    next.translateTitles === currentConfig.translateTitles &&
    next.targetLang === currentConfig.targetLang &&
    next.baseUrl === currentConfig.baseUrl &&
    next.model === currentConfig.model
  ) {
    return currentConfig;
  }

  currentConfig = next;
  void enqueuePersistConfig(next);
  emitConfigChange();
  return next;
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
  readonly endpointPath?: string | undefined;
  readonly connection: CustomServerConnection;
  readonly environmentId?: EnvironmentId | null | undefined;
}): string {
  const { config, text, kind, connection } = input;
  const provider = config.mode === "llm" ? [config.baseUrl, config.model] : null;
  const endpoint = buildCustomApiUrl(
    connection.httpBaseUrl,
    input.endpointPath ?? DEFAULT_THOUGHT_TRANSLATE_ENDPOINT,
  );
  return JSON.stringify([
    input.environmentId ?? connection.dpop?.environmentId ?? null,
    endpoint,
    config.mode,
    config.targetLang,
    provider,
    kind,
    hashText(text),
  ]);
}

export function getCachedThoughtTranslation(cacheKey: string): string | null {
  return translationCache.get(cacheKey) ?? null;
}

export function getThoughtTranslationCacheSize(): number {
  return translationCache.size;
}

function subscribeThoughtTranslationCache(listener: () => void): () => void {
  cacheListeners.add(listener);
  return () => {
    cacheListeners.delete(listener);
  };
}

export function useThoughtTranslationCacheSize(): number {
  return useSyncExternalStore(
    subscribeThoughtTranslationCache,
    getThoughtTranslationCacheSize,
    () => 0,
  );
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
  emitCacheChange();
}

export function clearThoughtTranslationCache(): void {
  const hadEntries = translationCache.size > 0;
  translationCache.clear();
  inFlightTranslations.clear();
  if (hadEntries) {
    emitCacheChange();
  }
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
  if (collapsed.length === 0) return "";
  return sliceWithoutSplittingSurrogatePair(collapsed, MAX_THOUGHT_TITLE_LENGTH);
}

export function isAlreadyTargetChinese(text: string, targetLang: string): boolean {
  if (!targetLang.toLowerCase().startsWith("zh")) {
    return false;
  }
  const stripped = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/gi, " ");
  const withoutPaths = parseSourcePathSpans(stripped)
    .filter((span) => span.kind === "text")
    .map((span) => span.text)
    .join(" ");
  const hasEnglishWords = /[A-Za-z]{3,}/.test(withoutPaths);
  const hasCjk = /[\u4e00-\u9fff]/.test(withoutPaths);
  return !hasEnglishWords && hasCjk;
}

export function shouldTranslateThoughtTitle(input: {
  readonly config: ThoughtTranslatorConfig;
  readonly sourceText: string;
  readonly isStreaming?: boolean | undefined;
}): boolean {
  if (input.isStreaming) return false;
  if (input.config.mode === "off" || !input.config.translateTitles) return false;
  const titleText = normalizeThoughtTitleSource(input.sourceText);
  return titleText.length > 0 && /[A-Za-z]{3,}/.test(titleText);
}

export type ThoughtTranslationResult =
  | { readonly ok: true; readonly translatedText: string; readonly fromCache: boolean }
  | {
      readonly ok: false;
      readonly skipped?: boolean | undefined;
      readonly fallbackText: string;
      readonly error: string;
    };

export async function requestThoughtTranslation(input: {
  readonly text: string;
  readonly kind?: ThoughtTranslationKind | undefined;
  readonly isStreaming?: boolean | undefined;
  readonly forceRetry?: boolean | undefined;
  readonly config?: ThoughtTranslatorConfig | undefined;
  readonly apiKey?: string | undefined;
  readonly connection: CustomServerConnection | null | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly endpointPath?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<ThoughtTranslationResult> {
  const config = input.config ?? getThoughtTranslatorConfigSnapshot();
  const kind = input.kind ?? "thought";
  const text = kind === "title" ? normalizeThoughtTitleSource(input.text) : input.text.trim();

  if (config.mode === "off") {
    return {
      ok: false,
      skipped: true,
      fallbackText: text,
      error: "思考翻译已关闭。",
    };
  }

  if (input.isStreaming && !input.forceRetry) {
    return {
      ok: false,
      skipped: true,
      fallbackText: text,
      error: "等待思考内容输出完成。",
    };
  }

  if (text.length === 0) {
    return {
      ok: false,
      skipped: true,
      fallbackText: "",
      error: "没有可翻译的内容。",
    };
  }

  if (!input.forceRetry && isAlreadyTargetChinese(text, config.targetLang)) {
    return {
      ok: false,
      skipped: true,
      fallbackText: text,
      error: "原文已是中文。",
    };
  }

  const endpointPath = input.endpointPath ?? DEFAULT_THOUGHT_TRANSLATE_ENDPOINT;
  const connection = input.connection;
  if (!connection || !buildCustomApiUrl(connection.httpBaseUrl, endpointPath)) {
    return {
      ok: false,
      fallbackText: text,
      error: "当前未连接任何环境。",
    };
  }
  const translationKey = buildThoughtTranslationCacheKey({
    config,
    text,
    kind,
    connection,
    endpointPath,
    environmentId: input.environmentId,
  });
  const cacheKey = input.isStreaming ? `snapshot:${translationKey}` : translationKey;

  if (input.signal?.aborted) {
    return {
      ok: false,
      fallbackText: text,
      error: readAbortErrorMessage(input.signal),
    };
  }

  if (input.forceRetry) {
    if (translationCache.delete(cacheKey)) {
      emitCacheChange();
    }
  } else {
    const cached = getCachedThoughtTranslation(cacheKey);
    if (cached !== null) {
      return { ok: true, translatedText: cached, fromCache: true };
    }
    const pending = inFlightTranslations.get(cacheKey);
    if (pending && !pending.controller.signal.aborted) {
      return awaitSharedTranslation(pending, text, input.signal);
    }
  }

  const apiKey = input.apiKey ?? getThoughtTranslatorApiKey();
  const controller = new AbortController();
  const generation = translationQueueGeneration;

  const requestPromise: Promise<ThoughtTranslationResult> = (async () => {
    const acquired = await acquireTranslationSlot(controller.signal);
    if (!acquired || controller.signal.aborted) {
      if (acquired) {
        releaseTranslationSlot(generation);
      }
      return {
        ok: false,
        fallbackText: text,
        error: readAbortErrorMessage(controller.signal),
      };
    }
    try {
      const response = await fetchCustomApi({
        connection,
        pathname: endpointPath,
        method: "POST",
        includeJsonContentType: true,
        fetchImpl: input.fetchImpl,
        signal: controller.signal,
        body: JSON.stringify({
          mode: config.mode,
          text,
          targetLang: config.targetLang,
          kind,
          ...(input.forceRetry ? { forceRetry: true } : {}),
          ...(input.isStreaming ? { isStreaming: true } : {}),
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
        return { ok: false, fallbackText: text, error: message };
      }

      const translatedText =
        typeof payload.translatedText === "string" ? payload.translatedText.trim() : "";
      if (translatedText.length === 0) {
        return { ok: false, fallbackText: text, error: "服务端返回了空译文。" };
      }

      return { ok: true, translatedText, fromCache: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : "网络请求失败。";
      return { ok: false, fallbackText: text, error: message };
    } finally {
      releaseTranslationSlot(generation);
    }
  })();

  const entry: InFlightTranslationEntry = {
    controller,
    promise: requestPromise,
    waiters: 0,
    settled: false,
  };
  inFlightTranslations.set(cacheKey, entry);
  void requestPromise.then((result) => {
    entry.settled = true;
    if (inFlightTranslations.get(cacheKey) !== entry) return;
    inFlightTranslations.delete(cacheKey);
    if (result.ok && !input.isStreaming && !controller.signal.aborted) {
      storeCachedThoughtTranslation(cacheKey, result.translatedText);
    }
  });
  return awaitSharedTranslation(entry, text, input.signal);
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
  storageAdapter = null;
  hydrated = false;
  hasLocalMutation = false;
  hydratePromise = null;
  persistChain = Promise.resolve();
  currentConfig = DEFAULT_THOUGHT_TRANSLATOR_CONFIG;
  currentApiKey = "";
  serverHasApiKey = false;
  translationQueueGeneration += 1;
  activeTranslationRequests = 0;
  for (const slot of queuedTranslationSlots.splice(0)) {
    slot.signal.removeEventListener("abort", slot.onAbort);
    slot.resolve(false);
  }
  for (const entry of inFlightTranslations.values()) {
    entry.controller.abort();
  }
  clearThoughtTranslationCache();
  emitApiKeyChange();
  emitServerHasApiKeyChange();
  emitConfigChange();
}
