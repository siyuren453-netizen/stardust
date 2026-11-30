import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { fetchWebCustomApi } from "./customHttpClient";
import { DEFAULT_QUICK_PROMPTS, type QuickPromptItem } from "./i18n/customText";

export type { QuickPromptItem };

interface PersonalPreferences {
  readonly compactSidebar: boolean;
  readonly compactSettings: boolean;
  readonly showSidebarQuickBar: boolean;
  readonly activeOnlyFilter: boolean;
  readonly quickPrompts: readonly QuickPromptItem[];
}

export interface PersonalSyncThoughtTranslatorRemote {
  readonly mode?: "off" | "machine" | "llm" | undefined;
  readonly view?: "immersive" | "bilingual" | undefined;
  readonly translateTitles?: boolean | undefined;
  readonly targetLang?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly hasApiKey: boolean;
}

export interface PersonalSyncDocument {
  readonly version: number;
  readonly updatedAt: string;
  readonly quickPrompts?: readonly QuickPromptItem[] | undefined;
  readonly thoughtTranslator?: PersonalSyncThoughtTranslatorRemote | undefined;
  readonly assistantReadWatermarks: Readonly<Record<string, number>>;
}

export interface PersonalSyncThoughtTranslatorPatch {
  readonly mode?: "off" | "machine" | "llm" | undefined;
  readonly view?: "immersive" | "bilingual" | undefined;
  readonly translateTitles?: boolean | undefined;
  readonly targetLang?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly apiKey?: string | undefined;
  readonly clearApiKey?: boolean | undefined;
}

export interface PersonalSyncPatchPayload {
  readonly quickPrompts?: readonly QuickPromptItem[] | undefined;
  readonly thoughtTranslator?: PersonalSyncThoughtTranslatorPatch | undefined;
  readonly assistantReadWatermarks?: Readonly<Record<string, number>> | undefined;
}

export interface PersonalSyncRequestOptions {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export const PERSONAL_PREFERENCES_STORAGE_KEY = "stardust:custom:personal-preferences:v1";
export const PERSONAL_SYNC_API_PATH = "/api/custom/personal-sync";

const DEFAULT_PERSONAL_PREFERENCES: PersonalPreferences = Object.freeze({
  compactSidebar: true,
  compactSettings: true,
  showSidebarQuickBar: true,
  activeOnlyFilter: false,
  quickPrompts: DEFAULT_QUICK_PROMPTS,
});

const listeners = new Set<() => void>();
let cachedPreferences: PersonalPreferences | null = null;
let cachedStorageRaw: string | null | undefined;
let quickPromptSequence = 0;
let storageListenerAttached = false;

let inFlightPersonalSyncGet: Promise<PersonalSyncDocument | null> | null = null;
let hasAutoSyncedQuickPrompts = false;
let hasLocalQuickPromptMutationSinceBoot = false;
let quickPromptPushInFlight = false;
let pendingQuickPromptsPush: readonly QuickPromptItem[] | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function canAutoSyncPersonalState(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.location?.href === "string" &&
    window.location.href.length > 0 &&
    typeof fetch === "function"
  );
}

function readStorageRaw(): string | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return localStorage.getItem(PERSONAL_PREFERENCES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorageRaw(serialized: string): boolean {
  if (typeof localStorage === "undefined") {
    return false;
  }
  try {
    localStorage.setItem(PERSONAL_PREFERENCES_STORAGE_KEY, serialized);
    return true;
  } catch {
    // Keep the in-memory preferences authoritative when storage quota or private mode blocks writes.
    return false;
  }
}

function sanitizeQuickPrompt(entry: unknown, index: number): QuickPromptItem | null {
  if (typeof entry !== "object" || entry === null) {
    return null;
  }
  const candidate = entry as Record<string, unknown>;
  const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
  const content = typeof candidate.content === "string" ? candidate.content.trim() : "";
  if (title.length === 0 || content.length === 0) {
    return null;
  }
  const rawId = typeof candidate.id === "string" ? candidate.id.trim() : "";
  const id = rawId.length > 0 ? rawId : `custom-prompt-${index + 1}`;
  const tag = typeof candidate.tag === "string" ? candidate.tag.trim() : "";
  return { id, title, tag, content };
}

function normalizeQuickPrompts(entries: readonly unknown[]): readonly QuickPromptItem[] {
  const seenIds = new Set<string>();
  const normalized: QuickPromptItem[] = [];
  for (const [index, entry] of entries.entries()) {
    const item = sanitizeQuickPrompt(entry, index);
    if (!item || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    normalized.push(item);
  }
  return normalized;
}

function quickPromptsEqual(
  left: readonly QuickPromptItem[],
  right: readonly QuickPromptItem[],
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a.id !== b.id || a.title !== b.title || a.tag !== b.tag || a.content !== b.content) {
      return false;
    }
  }
  return true;
}

function parseRemoteThoughtTranslator(
  raw: unknown,
): PersonalSyncThoughtTranslatorRemote | undefined {
  if (!isRecord(raw)) return undefined;
  const mode =
    raw.mode === "off" || raw.mode === "machine" || raw.mode === "llm" ? raw.mode : undefined;
  const view = raw.view === "immersive" || raw.view === "bilingual" ? raw.view : undefined;
  const translateTitles =
    typeof raw.translateTitles === "boolean" ? raw.translateTitles : undefined;
  const targetLang =
    typeof raw.targetLang === "string" && raw.targetLang.trim().length > 0
      ? raw.targetLang.trim()
      : undefined;
  const baseUrl = typeof raw.baseUrl === "string" ? raw.baseUrl.trim() : undefined;
  const model = typeof raw.model === "string" ? raw.model.trim() : undefined;
  return {
    ...(mode !== undefined ? { mode } : {}),
    ...(view !== undefined ? { view } : {}),
    ...(translateTitles !== undefined ? { translateTitles } : {}),
    ...(targetLang !== undefined ? { targetLang } : {}),
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(model !== undefined ? { model } : {}),
    hasApiKey: raw.hasApiKey === true,
  };
}

function parsePersonalSyncDocument(raw: unknown): PersonalSyncDocument | null {
  if (!isRecord(raw) || raw.ok !== true) {
    return null;
  }
  const version =
    typeof raw.version === "number" && Number.isFinite(raw.version) ? Math.max(0, raw.version) : 0;
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  const quickPrompts = Array.isArray(raw.quickPrompts)
    ? normalizeQuickPrompts(raw.quickPrompts)
    : undefined;
  const thoughtTranslator = parseRemoteThoughtTranslator(raw.thoughtTranslator);
  const assistantReadWatermarks: Record<string, number> = {};
  if (isRecord(raw.assistantReadWatermarks)) {
    for (const [key, value] of Object.entries(raw.assistantReadWatermarks)) {
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        assistantReadWatermarks[key] = Math.trunc(value);
      }
    }
  }
  return {
    version,
    updatedAt,
    ...(quickPrompts !== undefined ? { quickPrompts } : {}),
    ...(thoughtTranslator !== undefined ? { thoughtTranslator } : {}),
    assistantReadWatermarks,
  };
}

export async function fetchPersonalSyncDocument(
  options?: PersonalSyncRequestOptions,
): Promise<PersonalSyncDocument | null> {
  const canCoalesce =
    options?.fetchImpl === undefined &&
    options?.environmentId === undefined &&
    options?.signal === undefined;
  if (canCoalesce && inFlightPersonalSyncGet !== null) {
    return inFlightPersonalSyncGet;
  }

  const request = (async (): Promise<PersonalSyncDocument | null> => {
    try {
      const response = await fetchWebCustomApi(PERSONAL_SYNC_API_PATH, {
        method: "GET",
        environmentId: options?.environmentId,
        headers: { Accept: "application/json" },
        ...(options?.signal !== undefined ? { signal: options.signal } : {}),
        ...(options?.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
      });
      if (!response.ok) {
        return null;
      }
      const raw = (await response.json().catch(() => null)) as unknown;
      return parsePersonalSyncDocument(raw);
    } catch {
      return null;
    }
  })();

  if (canCoalesce) {
    inFlightPersonalSyncGet = request;
    void request.finally(() => {
      if (inFlightPersonalSyncGet === request) {
        inFlightPersonalSyncGet = null;
      }
    });
  }

  return request;
}

export async function patchPersonalSyncDocument(
  patch: PersonalSyncPatchPayload,
  options?: PersonalSyncRequestOptions,
): Promise<PersonalSyncDocument | null> {
  try {
    const response = await fetchWebCustomApi(PERSONAL_SYNC_API_PATH, {
      method: "PUT",
      environmentId: options?.environmentId,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(patch),
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      ...(options?.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
    });
    if (!response.ok) {
      return null;
    }
    const raw = (await response.json().catch(() => null)) as unknown;
    return parsePersonalSyncDocument(raw);
  } catch {
    return null;
  }
}

function scheduleQuickPromptsServerPush(quickPrompts: readonly QuickPromptItem[]): void {
  if (!canAutoSyncPersonalState()) {
    return;
  }
  pendingQuickPromptsPush = quickPrompts;
  if (quickPromptPushInFlight) {
    return;
  }
  quickPromptPushInFlight = true;
  void (async () => {
    try {
      while (pendingQuickPromptsPush !== null) {
        const nextBatch = pendingQuickPromptsPush;
        pendingQuickPromptsPush = null;
        await patchPersonalSyncDocument({ quickPrompts: nextBatch });
      }
    } finally {
      quickPromptPushInFlight = false;
    }
  })();
}

function parsePersonalPreferences(raw: string | null): PersonalPreferences {
  if (raw === null || raw.trim().length === 0) {
    return DEFAULT_PERSONAL_PREFERENCES;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return DEFAULT_PERSONAL_PREFERENCES;
    }
    const record = parsed as Record<string, unknown>;
    const quickPrompts: readonly QuickPromptItem[] = Array.isArray(record.quickPrompts)
      ? normalizeQuickPrompts(record.quickPrompts)
      : DEFAULT_QUICK_PROMPTS;
    return {
      compactSidebar:
        typeof record.compactSidebar === "boolean"
          ? record.compactSidebar
          : DEFAULT_PERSONAL_PREFERENCES.compactSidebar,
      compactSettings:
        typeof record.compactSettings === "boolean"
          ? record.compactSettings
          : DEFAULT_PERSONAL_PREFERENCES.compactSettings,
      showSidebarQuickBar:
        typeof record.showSidebarQuickBar === "boolean"
          ? record.showSidebarQuickBar
          : DEFAULT_PERSONAL_PREFERENCES.showSidebarQuickBar,
      activeOnlyFilter:
        typeof record.activeOnlyFilter === "boolean"
          ? record.activeOnlyFilter
          : DEFAULT_PERSONAL_PREFERENCES.activeOnlyFilter,
      quickPrompts,
    };
  } catch {
    return DEFAULT_PERSONAL_PREFERENCES;
  }
}

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== PERSONAL_PREFERENCES_STORAGE_KEY) {
    return;
  }
  const nextRaw = event.key === null ? readStorageRaw() : event.newValue;
  if (nextRaw === cachedStorageRaw && cachedPreferences !== null) {
    return;
  }
  cachedStorageRaw = nextRaw;
  cachedPreferences = parsePersonalPreferences(nextRaw);
  emitChange();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  storageListenerAttached = true;
}

export async function syncPersonalPreferencesFromServer(
  options?: PersonalSyncRequestOptions,
): Promise<boolean> {
  const remote = await fetchPersonalSyncDocument(options);
  if (remote === null) {
    return false;
  }

  const current = getPersonalPreferencesSnapshot();
  if (remote.quickPrompts !== undefined) {
    if (
      !hasLocalQuickPromptMutationSinceBoot &&
      !quickPromptsEqual(current.quickPrompts, remote.quickPrompts)
    ) {
      commitPersonalPreferences(
        {
          ...current,
          quickPrompts: remote.quickPrompts,
        },
        false,
      );
    }
    return true;
  }

  if (!quickPromptsEqual(current.quickPrompts, DEFAULT_QUICK_PROMPTS)) {
    await patchPersonalSyncDocument({ quickPrompts: current.quickPrompts }, options);
  }
  return true;
}

export function getPersonalPreferencesSnapshot(): PersonalPreferences {
  if (cachedPreferences !== null) {
    return cachedPreferences;
  }
  const raw = readStorageRaw();
  cachedStorageRaw = raw;
  cachedPreferences = parsePersonalPreferences(raw);
  return cachedPreferences;
}

export function subscribePersonalPreferences(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  if (!hasAutoSyncedQuickPrompts && canAutoSyncPersonalState()) {
    hasAutoSyncedQuickPrompts = true;
    void syncPersonalPreferencesFromServer();
  }
  return () => {
    listeners.delete(listener);
  };
}

export function usePersonalPreferences(): PersonalPreferences {
  return useSyncExternalStore(
    subscribePersonalPreferences,
    getPersonalPreferencesSnapshot,
    () => DEFAULT_PERSONAL_PREFERENCES,
  );
}

function commitPersonalPreferences(
  next: PersonalPreferences,
  syncQuickPromptsToServer: boolean,
): PersonalPreferences {
  const serialized = JSON.stringify(next);
  cachedPreferences = next;
  if (writeStorageRaw(serialized)) {
    cachedStorageRaw = serialized;
  }
  emitChange();
  if (syncQuickPromptsToServer) {
    hasLocalQuickPromptMutationSinceBoot = true;
    scheduleQuickPromptsServerPush(next.quickPrompts);
  }
  return next;
}

function updatePersonalPreferences(
  patch: Partial<
    Pick<
      PersonalPreferences,
      "compactSidebar" | "compactSettings" | "showSidebarQuickBar" | "activeOnlyFilter"
    >
  >,
): PersonalPreferences {
  const current = getPersonalPreferencesSnapshot();
  const next: PersonalPreferences = {
    compactSidebar: patch.compactSidebar ?? current.compactSidebar,
    compactSettings: patch.compactSettings ?? current.compactSettings,
    showSidebarQuickBar: patch.showSidebarQuickBar ?? current.showSidebarQuickBar,
    activeOnlyFilter: patch.activeOnlyFilter ?? current.activeOnlyFilter,
    quickPrompts: current.quickPrompts,
  };
  if (
    next.compactSidebar === current.compactSidebar &&
    next.compactSettings === current.compactSettings &&
    next.showSidebarQuickBar === current.showSidebarQuickBar &&
    next.activeOnlyFilter === current.activeOnlyFilter
  ) {
    return current;
  }
  return commitPersonalPreferences(next, false);
}

export function setCompactSidebar(compactSidebar: boolean): PersonalPreferences {
  return updatePersonalPreferences({ compactSidebar });
}

export function setCompactSettings(compactSettings: boolean): PersonalPreferences {
  return updatePersonalPreferences({ compactSettings });
}

export function setShowSidebarQuickBar(showSidebarQuickBar: boolean): PersonalPreferences {
  return updatePersonalPreferences({ showSidebarQuickBar });
}

export function setActiveOnlyFilter(activeOnlyFilter: boolean): PersonalPreferences {
  return updatePersonalPreferences({ activeOnlyFilter });
}

function createQuickPromptId(existingIds: ReadonlySet<string>): string {
  const stamp = Date.now().toString(36);
  let candidate = `prompt-${stamp}-${++quickPromptSequence}`;
  while (existingIds.has(candidate)) {
    candidate = `prompt-${stamp}-${++quickPromptSequence}`;
  }
  return candidate;
}

export function addQuickPrompt(input: {
  readonly title: string;
  readonly tag?: string;
  readonly content: string;
}): QuickPromptItem | null {
  const title = input.title.trim();
  const content = input.content.trim();
  if (title.length === 0 || content.length === 0) {
    return null;
  }
  const tag = (input.tag ?? "").trim();
  const current = getPersonalPreferencesSnapshot();
  const existingIds = new Set(current.quickPrompts.map((item) => item.id));
  const created: QuickPromptItem = {
    id: createQuickPromptId(existingIds),
    title,
    tag,
    content,
  };
  commitPersonalPreferences(
    {
      ...current,
      quickPrompts: [created, ...current.quickPrompts],
    },
    true,
  );
  return created;
}

export function updateQuickPrompt(
  id: string,
  patch: {
    readonly title?: string;
    readonly tag?: string;
    readonly content?: string;
  },
): QuickPromptItem | null {
  const current = getPersonalPreferencesSnapshot();
  const existing = current.quickPrompts.find((item) => item.id === id);
  if (!existing) {
    return null;
  }
  const title = patch.title !== undefined ? patch.title.trim() : existing.title;
  const content = patch.content !== undefined ? patch.content.trim() : existing.content;
  const tag = patch.tag !== undefined ? patch.tag.trim() : existing.tag;
  if (title.length === 0 || content.length === 0) {
    return null;
  }
  const updated: QuickPromptItem = {
    id: existing.id,
    title,
    tag,
    content,
  };
  commitPersonalPreferences(
    {
      ...current,
      quickPrompts: current.quickPrompts.map((item) => (item.id === id ? updated : item)),
    },
    true,
  );
  return updated;
}

export function deleteQuickPrompt(id: string): (() => boolean) | null {
  const current = getPersonalPreferencesSnapshot();
  const index = current.quickPrompts.findIndex((item) => item.id === id);
  const deleted = current.quickPrompts[index];
  if (!deleted) return null;
  commitPersonalPreferences(
    {
      ...current,
      quickPrompts: current.quickPrompts.filter((item) => item.id !== id),
    },
    true,
  );
  return () => {
    const latest = getPersonalPreferencesSnapshot();
    if (latest.quickPrompts.some((item) => item.id === id)) return false;
    const quickPrompts = [...latest.quickPrompts];
    quickPrompts.splice(index, 0, deleted);
    commitPersonalPreferences({ ...latest, quickPrompts }, true);
    return true;
  };
}

export function resetQuickPrompts(): () => boolean {
  const current = getPersonalPreferencesSnapshot();
  const defaults = DEFAULT_QUICK_PROMPTS.map((item) => ({ ...item }));
  commitPersonalPreferences({ ...current, quickPrompts: defaults }, true);
  const previousPrompts = current.quickPrompts;
  return () => {
    const latest = getPersonalPreferencesSnapshot();
    if (latest.quickPrompts !== defaults) return false;
    commitPersonalPreferences({ ...latest, quickPrompts: previousPrompts }, true);
    return true;
  };
}

export function appendPromptText(existing: string, snippet: string): string {
  const normalizedSnippet = snippet.trim();
  if (normalizedSnippet.length === 0) {
    return existing;
  }
  if (existing.trim().length === 0) {
    return normalizedSnippet;
  }
  return `${existing.replace(/\s+$/, "")}\n\n${normalizedSnippet}`;
}

export function __resetPersonalPreferencesForTests(): void {
  cachedPreferences = null;
  cachedStorageRaw = undefined;
  quickPromptSequence = 0;
  inFlightPersonalSyncGet = null;
  hasAutoSyncedQuickPrompts = false;
  hasLocalQuickPromptMutationSinceBoot = false;
  quickPromptPushInFlight = false;
  pendingQuickPromptsPush = null;
}
