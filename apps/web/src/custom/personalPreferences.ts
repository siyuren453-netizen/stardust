import { useSyncExternalStore } from "react";

import { DEFAULT_QUICK_PROMPTS, type QuickPromptItem } from "./i18n/customText";

export { DEFAULT_QUICK_PROMPTS, type QuickPromptItem };

export interface PersonalPreferences {
  readonly compactSidebar: boolean;
  readonly compactSettings: boolean;
  readonly showSidebarQuickBar: boolean;
  readonly activeOnlyFilter: boolean;
  readonly quickPrompts: readonly QuickPromptItem[];
}

export const PERSONAL_PREFERENCES_STORAGE_KEY = "stardust:custom:personal-preferences:v1";

export const DEFAULT_PERSONAL_PREFERENCES: PersonalPreferences = Object.freeze({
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

function commitPersonalPreferences(next: PersonalPreferences): PersonalPreferences {
  const serialized = JSON.stringify(next);
  cachedPreferences = next;
  if (writeStorageRaw(serialized)) {
    cachedStorageRaw = serialized;
  }
  emitChange();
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
  return commitPersonalPreferences(next);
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
  commitPersonalPreferences({
    ...current,
    quickPrompts: [created, ...current.quickPrompts],
  });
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
  commitPersonalPreferences({
    ...current,
    quickPrompts: current.quickPrompts.map((item) => (item.id === id ? updated : item)),
  });
  return updated;
}

export function deleteQuickPrompt(id: string): (() => boolean) | null {
  const current = getPersonalPreferencesSnapshot();
  const index = current.quickPrompts.findIndex((item) => item.id === id);
  const deleted = current.quickPrompts[index];
  if (!deleted) return null;
  commitPersonalPreferences({
    ...current,
    quickPrompts: current.quickPrompts.filter((item) => item.id !== id),
  });
  return () => {
    const latest = getPersonalPreferencesSnapshot();
    if (latest.quickPrompts.some((item) => item.id === id)) return false;
    const quickPrompts = [...latest.quickPrompts];
    quickPrompts.splice(index, 0, deleted);
    commitPersonalPreferences({ ...latest, quickPrompts });
    return true;
  };
}

export function resetQuickPrompts(): () => boolean {
  const current = getPersonalPreferencesSnapshot();
  const defaults = DEFAULT_QUICK_PROMPTS.map((item) => ({ ...item }));
  commitPersonalPreferences({ ...current, quickPrompts: defaults });
  const previousPrompts = current.quickPrompts;
  return () => {
    const latest = getPersonalPreferencesSnapshot();
    if (latest.quickPrompts !== defaults) return false;
    commitPersonalPreferences({ ...latest, quickPrompts: previousPrompts });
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

export function __resetPersonalPreferencesCacheForTests(): void {
  cachedPreferences = null;
  cachedStorageRaw = undefined;
}
