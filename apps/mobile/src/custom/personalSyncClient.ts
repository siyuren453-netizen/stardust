/* oxlint-disable t3code/no-untranslated-copy -- custom mobile personal sync client intentionally uses concise Chinese error messages */
import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";
import {
  applySyncedMobileQuickPrompts,
  getMobileQuickPromptsSnapshot,
  hasLocalMobileQuickPromptsMutation,
  hydrateMobileQuickPrompts,
  type MobileQuickPrompt,
} from "./quickPrompts";
import {
  applySyncedThoughtTranslatorState,
  getThoughtTranslatorConfigSnapshot,
  hasLocalThoughtTranslatorMutation,
  hydrateThoughtTranslatorConfig,
  setThoughtTranslatorServerHasApiKey,
  type ThoughtTranslatorMode,
  type ThoughtTranslatorView,
} from "./thoughtTranslator";

export const MOBILE_PERSONAL_SYNC_PATH = "/api/custom/personal-sync";
export const MOBILE_ASSISTANT_VISITS_STORAGE_FILE = "mobile-assistant-visits.json";

const MAX_PERSISTED_ASSISTANT_VISITS = 2_000;
const MAX_SYNC_QUICK_PROMPTS = 200;

export interface PersonalSyncQuickPrompt {
  readonly id: string;
  readonly title: string;
  readonly tag: string;
  readonly content: string;
}

export interface PersonalSyncThoughtTranslatorState {
  readonly mode?: ThoughtTranslatorMode | undefined;
  readonly view?: ThoughtTranslatorView | undefined;
  readonly translateTitles?: boolean | undefined;
  readonly targetLang?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly hasApiKey: boolean;
}

export interface PersonalSyncThoughtTranslatorPatch {
  readonly mode?: ThoughtTranslatorMode | undefined;
  readonly view?: ThoughtTranslatorView | undefined;
  readonly translateTitles?: boolean | undefined;
  readonly targetLang?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly apiKey?: string | undefined;
  readonly clearApiKey?: boolean | undefined;
}

export interface PersonalSyncSnapshot {
  readonly ok: true;
  readonly version: number;
  readonly updatedAt: string;
  readonly quickPrompts?: ReadonlyArray<PersonalSyncQuickPrompt> | undefined;
  readonly thoughtTranslator?: PersonalSyncThoughtTranslatorState | undefined;
  readonly assistantReadWatermarks: Readonly<Record<string, number>>;
}

export interface PersonalSyncPatch {
  readonly quickPrompts?: ReadonlyArray<PersonalSyncQuickPrompt> | undefined;
  readonly thoughtTranslator?: PersonalSyncThoughtTranslatorPatch | undefined;
  readonly assistantReadWatermarks?: Readonly<Record<string, number>> | undefined;
}

export type PersonalSyncFetchResult =
  | { readonly ok: true; readonly data: PersonalSyncSnapshot }
  | {
      readonly ok: false;
      readonly statusCode?: number | undefined;
      readonly error: string;
    };

export interface MobileAssistantVisitsStorageAdapter {
  readonly read: () => Promise<string | null> | string | null;
  readonly write: (serialized: string) => Promise<void> | void;
}

export interface MergedAssistantReadWatermarksResult {
  readonly mergedVisits: Readonly<Record<string, string>>;
  readonly changedLocal: boolean;
  readonly missingOrNewerForRemote: Readonly<Record<string, number>>;
}

export interface RecordMobileAssistantVisitsResult {
  readonly visits: Readonly<Record<string, string>>;
  readonly changedWatermarks: Readonly<Record<string, number>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeIsoTimestampToMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.trunc(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : null;
  }
  return null;
}

function sanitizeSyncQuickPrompts(
  raw: unknown,
): ReadonlyArray<PersonalSyncQuickPrompt> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const normalized: PersonalSyncQuickPrompt[] = [];
  for (const [index, entry] of raw.entries()) {
    if (!isRecord(entry)) continue;
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    const content = typeof entry.content === "string" ? entry.content.trim() : "";
    if (title.length === 0 || content.length === 0) continue;
    const rawId = typeof entry.id === "string" ? entry.id.trim() : "";
    const id = rawId.length > 0 ? rawId : `quick-prompt-${index + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const tag = typeof entry.tag === "string" ? entry.tag.trim() : "";
    normalized.push(Object.freeze({ id, title, tag, content }));
    if (normalized.length >= MAX_SYNC_QUICK_PROMPTS) break;
  }
  return Object.freeze(normalized);
}

function sanitizeSyncThoughtTranslator(
  raw: unknown,
): PersonalSyncThoughtTranslatorState | undefined {
  if (!isRecord(raw)) return undefined;
  const mode: ThoughtTranslatorMode | undefined =
    raw.mode === "off" || raw.mode === "machine" || raw.mode === "llm" ? raw.mode : undefined;
  const view: ThoughtTranslatorView | undefined =
    raw.view === "immersive" || raw.view === "bilingual" ? raw.view : undefined;
  const translateTitles =
    typeof raw.translateTitles === "boolean" ? raw.translateTitles : undefined;
  const targetLang =
    typeof raw.targetLang === "string" && raw.targetLang.trim().length > 0
      ? raw.targetLang.trim()
      : undefined;
  const baseUrl = typeof raw.baseUrl === "string" ? raw.baseUrl.trim() : undefined;
  const model = typeof raw.model === "string" ? raw.model.trim() : undefined;
  return Object.freeze({
    ...(mode !== undefined ? { mode } : {}),
    ...(view !== undefined ? { view } : {}),
    ...(translateTitles !== undefined ? { translateTitles } : {}),
    ...(targetLang !== undefined ? { targetLang } : {}),
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(model !== undefined ? { model } : {}),
    hasApiKey: raw.hasApiKey === true,
  });
}

function sanitizeReadWatermarksRecord(raw: unknown): Readonly<Record<string, number>> {
  if (!isRecord(raw)) return Object.freeze({});
  const result: Record<string, number> = {};
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (key.length === 0) continue;
    const ms = normalizeIsoTimestampToMs(rawValue);
    if (ms === null) continue;
    const previous = result[key];
    if (previous === undefined || ms > previous) {
      result[key] = ms;
    }
  }
  return Object.freeze(result);
}

export function parsePersonalSyncPayload(raw: unknown): PersonalSyncSnapshot | null {
  if (!isRecord(raw) || raw.ok !== true) return null;
  const version =
    typeof raw.version === "number" && Number.isFinite(raw.version) && raw.version >= 0
      ? Math.trunc(raw.version)
      : 0;
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  const quickPrompts = sanitizeSyncQuickPrompts(raw.quickPrompts);
  const thoughtTranslator = sanitizeSyncThoughtTranslator(raw.thoughtTranslator);
  const assistantReadWatermarks = sanitizeReadWatermarksRecord(raw.assistantReadWatermarks);
  return Object.freeze({
    ok: true,
    version,
    updatedAt,
    ...(quickPrompts !== undefined ? { quickPrompts } : {}),
    ...(thoughtTranslator !== undefined ? { thoughtTranslator } : {}),
    assistantReadWatermarks,
  });
}

function readSyncErrorMessage(payload: unknown, status: number, fallback: string): string {
  if (isRecord(payload)) {
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error.trim();
    }
    if (typeof payload.message === "string" && payload.message.trim().length > 0) {
      return payload.message.trim();
    }
  }
  return `${fallback}（HTTP ${status}）。`;
}

export async function fetchMobilePersonalSync(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<PersonalSyncFetchResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, MOBILE_PERSONAL_SYNC_PATH)
  ) {
    return { ok: false, error: "当前未连接任何环境。" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: MOBILE_PERSONAL_SYNC_PATH,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const parsed = response.ok ? parsePersonalSyncPayload(payload) : null;
    if (!parsed) {
      return {
        ok: false,
        statusCode: response.status,
        error: readSyncErrorMessage(payload, response.status, "拉取个人同步配置失败"),
      };
    }
    return { ok: true, data: parsed };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "拉取个人同步配置失败，请检查网络连接。",
    };
  }
}

export async function pushMobilePersonalSync(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly patch: PersonalSyncPatch;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<PersonalSyncFetchResult> {
  if (
    !input.connection ||
    !buildCustomApiUrl(input.connection.httpBaseUrl, MOBILE_PERSONAL_SYNC_PATH)
  ) {
    return { ok: false, error: "当前未连接任何环境。" };
  }

  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname: MOBILE_PERSONAL_SYNC_PATH,
      method: "PUT",
      includeJsonContentType: true,
      body: JSON.stringify(input.patch),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const parsed = response.ok ? parsePersonalSyncPayload(payload) : null;
    if (!parsed) {
      return {
        ok: false,
        statusCode: response.status,
        error: readSyncErrorMessage(payload, response.status, "保存个人同步配置失败"),
      };
    }
    return { ok: true, data: parsed };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "保存个人同步配置失败，请检查网络连接。",
    };
  }
}

interface PersistVisitsJob {
  readonly serialized: string;
  readonly adapter: MobileAssistantVisitsStorageAdapter | null;
  readonly generation: number;
}

const EMPTY_VISITS: Readonly<Record<string, string>> = Object.freeze({});
const visitListeners = new Set<() => void>();
let cachedVisits: Readonly<Record<string, string>> = EMPTY_VISITS;
let visitsStorageAdapter: MobileAssistantVisitsStorageAdapter | null = null;
let visitsHydrated = false;
let visitsDirtyBeforeHydrate = false;
let visitsHydratePromise: Promise<Readonly<Record<string, string>>> | null = null;
let visitsPersistGeneration = 0;
let visitsPersistRunning = false;
const visitsPersistQueue: PersistVisitsJob[] = [];
const visitsPersistIdleWaiters = new Set<() => void>();

function notifyVisitsPersistIdleIfDone(): void {
  if (visitsPersistRunning || visitsPersistQueue.length > 0) return;
  for (const resolve of visitsPersistIdleWaiters) {
    resolve();
  }
  visitsPersistIdleWaiters.clear();
}

function resetVisitsPersistQueue(): void {
  visitsPersistGeneration += 1;
  visitsPersistQueue.length = 0;
  visitsPersistRunning = false;
  notifyVisitsPersistIdleIfDone();
}

function emitVisitsChange(): void {
  for (const listener of visitListeners) {
    listener();
  }
}

function pruneAssistantVisits(visits: Record<string, string>): Readonly<Record<string, string>> {
  const entries = Object.entries(visits);
  if (entries.length <= MAX_PERSISTED_ASSISTANT_VISITS) {
    return Object.freeze({ ...visits });
  }
  entries.sort((left, right) => {
    const rightMs = normalizeIsoTimestampToMs(right[1]) ?? 0;
    const leftMs = normalizeIsoTimestampToMs(left[1]) ?? 0;
    return rightMs - leftMs || left[0].localeCompare(right[0]);
  });
  return Object.freeze(Object.fromEntries(entries.slice(0, MAX_PERSISTED_ASSISTANT_VISITS)));
}

export function serializeMobileAssistantVisits(visits: Readonly<Record<string, string>>): string {
  return JSON.stringify({ version: 1, visits });
}

export function parseMobileAssistantVisitsJson(
  raw: string | null,
): Readonly<Record<string, string>> | null {
  if (raw === null || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const source = isRecord(parsed.visits) ? parsed.visits : parsed;
    const normalized: Record<string, string> = {};
    for (const [rawKey, rawValue] of Object.entries(source)) {
      if (rawKey === "version") continue;
      const key = rawKey.trim();
      if (key.length === 0) continue;
      const ms = normalizeIsoTimestampToMs(rawValue);
      if (ms === null) continue;
      const iso = typeof rawValue === "string" ? rawValue.trim() : new Date(ms).toISOString();
      const prevIso = normalized[key];
      const prevMs = prevIso !== undefined ? (normalizeIsoTimestampToMs(prevIso) ?? 0) : 0;
      if (ms >= prevMs) {
        normalized[key] = iso;
      }
    }
    return pruneAssistantVisits(normalized);
  } catch {
    return null;
  }
}

async function resolveDefaultVisitsFileStorage(): Promise<MobileAssistantVisitsStorageAdapter | null> {
  try {
    const { File, Paths } = await import("expo-file-system");
    const targetFile = new File(Paths.document, MOBILE_ASSISTANT_VISITS_STORAGE_FILE);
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

function executeVisitsPersistJob(job: PersistVisitsJob): Promise<void> | void {
  if (job.generation !== visitsPersistGeneration) return;
  if (job.adapter !== null) {
    try {
      const writeResult = job.adapter.write(job.serialized);
      if (writeResult && typeof (writeResult as PromiseLike<void>).then === "function") {
        return Promise.resolve(writeResult).then(
          () => undefined,
          () => undefined,
        );
      }
    } catch {
      // Keep in-memory watermarks usable even if local disk write fails.
    }
    return;
  }
  return resolveDefaultVisitsFileStorage()
    .then(async (resolved) => {
      if (!resolved || job.generation !== visitsPersistGeneration) return;
      await resolved.write(job.serialized);
    })
    .catch(() => undefined);
}

function pumpVisitsPersistQueue(): void {
  if (visitsPersistRunning) return;
  visitsPersistRunning = true;
  const runGeneration = visitsPersistGeneration;
  while (visitsPersistQueue.length > 0) {
    const nextJob = visitsPersistQueue.shift();
    if (!nextJob) break;
    const pendingPromise = executeVisitsPersistJob(nextJob);
    if (pendingPromise) {
      void pendingPromise.then(() => {
        if (runGeneration !== visitsPersistGeneration) return;
        visitsPersistRunning = false;
        pumpVisitsPersistQueue();
      });
      return;
    }
  }
  if (runGeneration === visitsPersistGeneration) {
    visitsPersistRunning = false;
    notifyVisitsPersistIdleIfDone();
  }
}

function enqueueVisitsPersist(visits: Readonly<Record<string, string>>): void {
  visitsPersistQueue.push({
    serialized: serializeMobileAssistantVisits(visits),
    adapter: visitsStorageAdapter,
    generation: visitsPersistGeneration,
  });
  pumpVisitsPersistQueue();
}

export function configureMobileAssistantVisitsStorage(
  adapter: MobileAssistantVisitsStorageAdapter | null,
): void {
  resetVisitsPersistQueue();
  visitsStorageAdapter = adapter;
  visitsHydrated = false;
  visitsDirtyBeforeHydrate = false;
  visitsHydratePromise = null;
}

export async function flushMobileAssistantVisitsPersistence(): Promise<void> {
  if (visitsHydratePromise) {
    await visitsHydratePromise;
  }
  if (!visitsPersistRunning && visitsPersistQueue.length === 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    visitsPersistIdleWaiters.add(resolve);
  });
}

function mergeIsoVisitMaps(
  base: Readonly<Record<string, string>>,
  incoming: Readonly<Record<string, string>>,
): { readonly merged: Readonly<Record<string, string>>; readonly changed: boolean } {
  const next: Record<string, string> = { ...base };
  let changed = false;
  for (const [key, incomingIso] of Object.entries(incoming)) {
    const incomingMs = normalizeIsoTimestampToMs(incomingIso);
    if (incomingMs === null) continue;
    const existingIso = next[key];
    const existingMs =
      existingIso !== undefined ? (normalizeIsoTimestampToMs(existingIso) ?? 0) : 0;
    if (existingIso === undefined || incomingMs > existingMs) {
      next[key] = incomingIso;
      changed = true;
    }
  }
  return {
    merged: changed ? pruneAssistantVisits(next) : base,
    changed,
  };
}

export async function hydrateMobileAssistantVisits(): Promise<Readonly<Record<string, string>>> {
  if (visitsHydrated) return cachedVisits;
  if (visitsHydratePromise) return visitsHydratePromise;
  visitsHydratePromise = (async () => {
    try {
      const adapter = visitsStorageAdapter ?? (await resolveDefaultVisitsFileStorage());
      const raw = adapter ? await adapter.read() : null;
      const parsed = parseMobileAssistantVisitsJson(raw);
      if (parsed !== null) {
        // Merge persisted visits with any in-memory visits recorded before hydration finished via Math.max.
        const { merged, changed } = mergeIsoVisitMaps(cachedVisits, parsed);
        if (changed) {
          cachedVisits = merged;
          emitVisitsChange();
        }
      }
    } catch {
      // Keep in-memory visits functional when local storage cannot be read.
    }
    visitsHydrated = true;
    visitsHydratePromise = null;
    if (visitsDirtyBeforeHydrate) {
      visitsDirtyBeforeHydrate = false;
      enqueueVisitsPersist(cachedVisits);
    }
    return cachedVisits;
  })();
  return visitsHydratePromise;
}

export function getMobileAssistantVisitsSnapshot(): Readonly<Record<string, string>> {
  return cachedVisits;
}

function subscribeMobileAssistantVisits(listener: () => void): () => void {
  visitListeners.add(listener);
  if (!visitsHydrated && !visitsHydratePromise) {
    void hydrateMobileAssistantVisits();
  }
  return () => {
    visitListeners.delete(listener);
  };
}

export function useMobileAssistantVisits(): Readonly<Record<string, string>> {
  return useSyncExternalStore(
    subscribeMobileAssistantVisits,
    getMobileAssistantVisitsSnapshot,
    () => EMPTY_VISITS,
  );
}

export function recordMobileAssistantVisits(
  environmentId: EnvironmentId,
  threadIds: ReadonlyArray<string>,
  visitedAt: string = new Date().toISOString(),
): RecordMobileAssistantVisitsResult {
  const visitedAtMs = normalizeIsoTimestampToMs(visitedAt);
  if (visitedAtMs === null || threadIds.length === 0) {
    return { visits: cachedVisits, changedWatermarks: Object.freeze({}) };
  }
  const normalizedIso = new Date(visitedAtMs).toISOString();
  const next: Record<string, string> = { ...cachedVisits };
  const changedWatermarks: Record<string, number> = {};
  let changed = false;

  for (const rawThreadId of threadIds) {
    const threadId = rawThreadId.trim();
    if (threadId.length === 0) continue;
    const key = `${environmentId}:${threadId}`;
    const existingIso = next[key];
    const existingMs =
      existingIso !== undefined ? (normalizeIsoTimestampToMs(existingIso) ?? 0) : 0;
    if (existingIso === undefined || visitedAtMs > existingMs) {
      next[key] = normalizedIso;
      changedWatermarks[key] = visitedAtMs;
      changed = true;
    }
  }

  if (changed) {
    cachedVisits = pruneAssistantVisits(next);
    if (visitsHydrated) {
      enqueueVisitsPersist(cachedVisits);
    } else {
      visitsDirtyBeforeHydrate = true;
      void hydrateMobileAssistantVisits();
    }
    emitVisitsChange();
  }

  return {
    visits: cachedVisits,
    changedWatermarks: Object.freeze(changedWatermarks),
  };
}

function resolveRemoteWatermarkLocalKey(
  rawKey: string,
  environmentId?: EnvironmentId | null,
): string {
  const trimmed = rawKey.trim();
  if (trimmed.includes(":")) {
    return trimmed;
  }
  if (environmentId !== undefined && environmentId !== null) {
    return `${environmentId}:${trimmed}`;
  }
  return trimmed;
}

export function mergeAssistantReadWatermarks(
  localVisitsByKey: Readonly<Record<string, string>>,
  remoteWatermarks: Readonly<Record<string, number>>,
  environmentId?: EnvironmentId | null,
): MergedAssistantReadWatermarksResult {
  const next: Record<string, string> = { ...localVisitsByKey };
  const remoteByLocalKey = new Map<string, number>();
  let changedLocal = false;

  for (const [rawKey, rawEpochMs] of Object.entries(remoteWatermarks)) {
    const remoteMs = normalizeIsoTimestampToMs(rawEpochMs);
    if (remoteMs === null) continue;
    const localKey = resolveRemoteWatermarkLocalKey(rawKey, environmentId);
    if (localKey.length === 0) continue;
    const prevRemoteMs = remoteByLocalKey.get(localKey) ?? 0;
    if (remoteMs > prevRemoteMs) {
      remoteByLocalKey.set(localKey, remoteMs);
    }

    const existingIso = next[localKey];
    const existingMs =
      existingIso !== undefined ? (normalizeIsoTimestampToMs(existingIso) ?? 0) : 0;
    if (existingIso === undefined || remoteMs > existingMs) {
      next[localKey] = new Date(remoteMs).toISOString();
      changedLocal = true;
    }
  }

  const missingOrNewerForRemote: Record<string, number> = {};
  const envPrefix =
    environmentId !== undefined && environmentId !== null ? `${environmentId}:` : null;
  for (const [key, localIso] of Object.entries(next)) {
    if (envPrefix !== null && !key.startsWith(envPrefix)) {
      continue;
    }
    const localMs = normalizeIsoTimestampToMs(localIso);
    if (localMs === null) continue;
    const remoteMs = remoteByLocalKey.get(key) ?? 0;
    if (localMs > remoteMs) {
      missingOrNewerForRemote[key] = localMs;
    }
  }

  return {
    mergedVisits: changedLocal ? pruneAssistantVisits(next) : localVisitsByKey,
    changedLocal,
    missingOrNewerForRemote: Object.freeze(missingOrNewerForRemote),
  };
}

export async function pushMobileAssistantReadWatermarks(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly watermarks: Readonly<Record<string, number>>;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<PersonalSyncFetchResult> {
  if (Object.keys(input.watermarks).length === 0) {
    return { ok: false, error: "没有需要同步的已读记录。" };
  }
  return pushMobilePersonalSync({
    connection: input.connection,
    patch: { assistantReadWatermarks: input.watermarks },
    fetchImpl: input.fetchImpl,
    signal: input.signal,
  });
}

export async function syncMobileAssistantReadWatermarks(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<{
  readonly ok: boolean;
  readonly visits: Readonly<Record<string, string>>;
  readonly pushedCount: number;
}> {
  await hydrateMobileAssistantVisits();

  const fetched = await fetchMobilePersonalSync({
    connection: input.connection,
    fetchImpl: input.fetchImpl,
    signal: input.signal,
  });
  if (!fetched.ok) {
    return { ok: false, visits: cachedVisits, pushedCount: 0 };
  }

  const merged = mergeAssistantReadWatermarks(
    cachedVisits,
    fetched.data.assistantReadWatermarks,
    input.environmentId,
  );
  if (merged.changedLocal) {
    cachedVisits = merged.mergedVisits;
    enqueueVisitsPersist(cachedVisits);
    emitVisitsChange();
  }

  const dirtyKeys = Object.keys(merged.missingOrNewerForRemote);
  if (dirtyKeys.length === 0 || input.signal?.aborted) {
    return { ok: true, visits: cachedVisits, pushedCount: 0 };
  }

  const pushed = await pushMobilePersonalSync({
    connection: input.connection,
    patch: { assistantReadWatermarks: merged.missingOrNewerForRemote },
    fetchImpl: input.fetchImpl,
    signal: input.signal,
  });
  if (pushed.ok) {
    const afterPush = mergeAssistantReadWatermarks(
      cachedVisits,
      pushed.data.assistantReadWatermarks,
      input.environmentId,
    );
    if (afterPush.changedLocal) {
      cachedVisits = afterPush.mergedVisits;
      enqueueVisitsPersist(cachedVisits);
      emitVisitsChange();
    }
    return { ok: true, visits: cachedVisits, pushedCount: dirtyKeys.length };
  }

  return { ok: true, visits: cachedVisits, pushedCount: 0 };
}

function toPersonalSyncQuickPrompts(
  prompts: ReadonlyArray<MobileQuickPrompt>,
): ReadonlyArray<PersonalSyncQuickPrompt> {
  return prompts.map((item) => ({
    id: item.id,
    title: item.title,
    tag: item.tag,
    content: item.content,
  }));
}

export async function pushMobileQuickPromptsToServer(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly prompts?: ReadonlyArray<MobileQuickPrompt> | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<PersonalSyncFetchResult> {
  const prompts = input.prompts ?? getMobileQuickPromptsSnapshot();
  return pushMobilePersonalSync({
    connection: input.connection,
    patch: { quickPrompts: toPersonalSyncQuickPrompts(prompts) },
    fetchImpl: input.fetchImpl,
    signal: input.signal,
  });
}

export async function syncMobileQuickPromptsWithServer(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<{ readonly ok: boolean; readonly prompts: ReadonlyArray<MobileQuickPrompt> }> {
  await hydrateMobileQuickPrompts();
  const fetched = await fetchMobilePersonalSync({
    connection: input.connection,
    fetchImpl: input.fetchImpl,
    signal: input.signal,
  });
  if (!fetched.ok) {
    return { ok: false, prompts: getMobileQuickPromptsSnapshot() };
  }
  if (fetched.data.quickPrompts !== undefined) {
    const applied = applySyncedMobileQuickPrompts(fetched.data.quickPrompts);
    return { ok: true, prompts: applied };
  }
  if (hasLocalMobileQuickPromptsMutation() && !input.signal?.aborted) {
    await pushMobileQuickPromptsToServer({
      connection: input.connection,
      prompts: getMobileQuickPromptsSnapshot(),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
  }
  return { ok: true, prompts: getMobileQuickPromptsSnapshot() };
}

export async function pushMobileThoughtTranslatorToServer(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly patch: PersonalSyncThoughtTranslatorPatch;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<PersonalSyncFetchResult> {
  const result = await pushMobilePersonalSync({
    connection: input.connection,
    patch: { thoughtTranslator: input.patch },
    fetchImpl: input.fetchImpl,
    signal: input.signal,
  });
  if (result.ok && result.data.thoughtTranslator !== undefined) {
    setThoughtTranslatorServerHasApiKey(result.data.thoughtTranslator.hasApiKey);
  }
  return result;
}

export async function syncMobileThoughtTranslatorWithServer(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<{ readonly ok: boolean; readonly hasApiKey: boolean }> {
  await hydrateThoughtTranslatorConfig();
  const fetched = await fetchMobilePersonalSync({
    connection: input.connection,
    fetchImpl: input.fetchImpl,
    signal: input.signal,
  });
  if (!fetched.ok) {
    return { ok: false, hasApiKey: false };
  }
  if (fetched.data.thoughtTranslator !== undefined) {
    applySyncedThoughtTranslatorState(fetched.data.thoughtTranslator);
    return { ok: true, hasApiKey: fetched.data.thoughtTranslator.hasApiKey };
  }
  if (hasLocalThoughtTranslatorMutation() && !input.signal?.aborted) {
    const local = getThoughtTranslatorConfigSnapshot();
    const pushed = await pushMobileThoughtTranslatorToServer({
      connection: input.connection,
      patch: {
        mode: local.mode,
        view: local.view,
        translateTitles: local.translateTitles,
        targetLang: local.targetLang,
        baseUrl: local.baseUrl,
        model: local.model,
      },
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    if (pushed.ok && pushed.data.thoughtTranslator !== undefined) {
      return { ok: true, hasApiKey: pushed.data.thoughtTranslator.hasApiKey };
    }
  }
  return { ok: true, hasApiKey: false };
}

export function __resetMobileAssistantVisitsForTests(): void {
  resetVisitsPersistQueue();
  visitsStorageAdapter = null;
  cachedVisits = EMPTY_VISITS;
  visitsHydrated = false;
  visitsDirtyBeforeHydrate = false;
  visitsHydratePromise = null;
  visitListeners.clear();
}
/* oxlint-enable t3code/no-untranslated-copy */
