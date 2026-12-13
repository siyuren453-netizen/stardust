import {
  PERSONAL_SYNC_API_PATH,
  PERSONAL_SYNC_MAX_QUICK_PROMPTS,
  parsePersonalSyncConflict,
  rebasePersonalSyncPatch,
  parsePersonalSyncPayload,
  sanitizeSyncQuickPrompts,
  type PersonalSyncSnapshot,
  type PersonalSyncPatch as PersonalSyncPatchPayload,
} from "@t3tools/shared/custom/personal-sync";
export type {
  PersonalSyncThoughtTranslatorState as PersonalSyncThoughtTranslatorRemote,
  PersonalSyncThoughtTranslatorPatch,
  PersonalSyncPatch as PersonalSyncPatchPayload,
} from "@t3tools/shared/custom/personal-sync";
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

export type PersonalSyncDocument = Omit<PersonalSyncSnapshot, "ok">;
export interface PersonalSyncRequestOptions {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export const PERSONAL_PREFERENCES_STORAGE_KEY = "stardust:custom:personal-preferences:v1";
export { PERSONAL_SYNC_API_PATH };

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
// A durable pre-edit copy distinguishes intentional deletion from a prompt
// created on another device. Only the prompts (never unrelated sync data) persist.
let quickPromptBase: readonly QuickPromptItem[] | undefined;
let lastPromptSnapshot: PersonalSyncDocument | null = null;
let syncingPrompts: Promise<boolean> | null = null;

export function canAutoSyncPersonalState(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.location?.href === "string" &&
    window.location.href.length > 0 &&
    typeof fetch === "function"
  );
}

function readStorageRaw(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(PERSONAL_PREFERENCES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorageRaw(serialized: string): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(PERSONAL_PREFERENCES_STORAGE_KEY, serialized);
    return true;
  } catch {
    // Keep the in-memory preferences authoritative when storage quota or private mode blocks writes.
    return false;
  }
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

function parsePersonalSyncDocument(raw: unknown): PersonalSyncDocument | null {
  const snapshot = parsePersonalSyncPayload(raw);
  if (!snapshot) return null;
  const { ok: _ok, ...document } = snapshot;
  return document;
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
  base?: PersonalSyncDocument,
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
    const raw = (await response.json().catch(() => null)) as unknown;
    if (response.status === 409 && base && !options?.signal?.aborted) {
      const latest = parsePersonalSyncConflict(raw);
      if (latest) {
        const rebased = rebasePersonalSyncPatch({ ...base, ok: true }, patch, latest);
        // At most one retry. A second conflict leaves the pending copy intact.
        return patchPersonalSyncDocument(rebased, options);
      }
    }
    if (!response.ok) return null;
    return parsePersonalSyncDocument(raw);
  } catch {
    return null;
  }
}

function scheduleQuickPromptsServerPush(): void {
  if (canAutoSyncPersonalState() && !syncingPrompts) {
    void synchronizePrompts(undefined, lastPromptSnapshot);
  }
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
    quickPromptBase = sanitizeSyncQuickPrompts(record.quickPromptBase);
    const quickPrompts: readonly QuickPromptItem[] = Array.isArray(record.quickPrompts)
      ? (sanitizeSyncQuickPrompts(record.quickPrompts) ?? [])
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
  if (quickPromptBase) return; // another tab must not discard this tab's unsent edits
  const nextRaw = event.key === null ? readStorageRaw() : event.newValue;
  lastPromptSnapshot = null;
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

function synchronizePrompts(
  options?: PersonalSyncRequestOptions,
  cached?: PersonalSyncDocument | null,
): Promise<boolean> {
  if (syncingPrompts) return syncingPrompts;
  const run = async () => {
    let remote = cached ?? (await fetchPersonalSyncDocument(options));
    if (!remote || options?.signal?.aborted) return false;
    let current = getPersonalPreferencesSnapshot();
    if (
      quickPromptBase === undefined &&
      remote.quickPrompts === undefined &&
      !quickPromptsEqual(current.quickPrompts, DEFAULT_QUICK_PROMPTS)
    ) {
      // Legacy local-only install seeding an empty server.
      quickPromptBase = [];
      commitPersonalPreferences(current, false);
    }
    while (quickPromptBase !== undefined) {
      const local = current.quickPrompts;
      const patch =
        remote.quickPrompts === undefined
          ? { quickPrompts: local, expectedVersion: remote.version }
          : rebasePersonalSyncPatch(
              { ...remote, ok: true, quickPrompts: quickPromptBase },
              { quickPrompts: local },
              { ...remote, ok: true },
            );
      const saved = await patchPersonalSyncDocument(patch, options, remote);
      if (!saved) return false;
      remote = saved;
      current = getPersonalPreferencesSnapshot();
      // More edits arrived during PUT. Keep them and rebase only the new delta.
      quickPromptBase = current.quickPrompts === local ? undefined : local;
      if (quickPromptBase !== undefined) commitPersonalPreferences(current, false);
    }
    lastPromptSnapshot = remote;
    const next =
      remote.quickPrompts && !quickPromptsEqual(current.quickPrompts, remote.quickPrompts)
        ? { ...current, quickPrompts: remote.quickPrompts }
        : current;
    commitPersonalPreferences(next, false);
    return true;
  };
  const started = getPersonalPreferencesSnapshot().quickPrompts;
  syncingPrompts = run()
    .catch(() => false)
    .finally(() => {
      syncingPrompts = null;
      // An edit can also arrive between the last acknowledgement and finally().
      if (quickPromptBase && started !== getPersonalPreferencesSnapshot().quickPrompts) {
        scheduleQuickPromptsServerPush();
      }
    });
  return syncingPrompts;
}

export function syncPersonalPreferencesFromServer(
  options?: PersonalSyncRequestOptions,
): Promise<boolean> {
  // An explicit refresh has its own connection, fetch and cancellation scope.
  // Do not return an unrelated in-flight PUT's status as the refresh result.
  return syncingPrompts
    ? syncingPrompts.then(() => synchronizePrompts(options))
    : synchronizePrompts(options);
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
  if (syncQuickPromptsToServer) quickPromptBase ??= getPersonalPreferencesSnapshot().quickPrompts;
  const serialized = JSON.stringify({ ...next, quickPromptBase });
  cachedPreferences = next;
  if (writeStorageRaw(serialized)) {
    cachedStorageRaw = serialized;
  }
  emitChange();
  if (syncQuickPromptsToServer) {
    scheduleQuickPromptsServerPush();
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
  if (
    current.quickPrompts.length >= PERSONAL_SYNC_MAX_QUICK_PROMPTS ||
    title.length > 120 ||
    tag.length > 64 ||
    content.length > 8_000
  )
    return null;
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
  if (title.length > 120 || tag.length > 64 || content.length > 8_000) return null;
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
    if (
      latest.quickPrompts.length >= PERSONAL_SYNC_MAX_QUICK_PROMPTS ||
      latest.quickPrompts.some((item) => item.id === id)
    )
      return false;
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
  quickPromptBase = undefined;
  lastPromptSnapshot = null;
  syncingPrompts = null;
}
