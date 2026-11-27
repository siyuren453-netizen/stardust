import {
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionDescriptor, ProviderOptionSelection } from "@t3tools/contracts";

export const MODEL_EFFORT_MEMORY_STORAGE_KEY = "stardust.custom.modelEffortMemory.v1";

const MAX_REMEMBERED_MODELS = 200;

export interface RememberedModelEffortEntry {
  readonly optionId: string;
  readonly value: string | boolean;
  readonly updatedAt: number;
}

export interface CascadingEffortPickEvent {
  readonly instanceId: string;
  readonly model: string;
  readonly optionId: string;
  readonly value: string | boolean;
}

interface StoredModelEffortMemoryPayload {
  readonly version: 1;
  readonly entries: Record<string, RememberedModelEffortEntry>;
}

let memoryCache: Map<string, RememberedModelEffortEntry> | null = null;
let storageListenerAttached = false;
const cascadingListeners = new Set<(event: CascadingEffortPickEvent) => void>();

export function makeModelEffortMemoryKey(instanceId: string, modelSlug: string): string {
  return `${instanceId.trim()}:${modelSlug.trim()}`;
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function parseEntry(raw: unknown): RememberedModelEffortEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const optionId = typeof record.optionId === "string" ? record.optionId.trim() : "";
  if (!optionId) return null;
  const value = record.value;
  if (typeof value !== "string" && typeof value !== "boolean") return null;
  if (typeof value === "string" && value.trim().length === 0) return null;
  const updatedAt =
    typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt)
      ? record.updatedAt
      : 0;
  return {
    optionId,
    value: typeof value === "string" ? value.trim() : value,
    updatedAt,
  };
}

function loadFromStorage(): Map<string, RememberedModelEffortEntry> {
  const map = new Map<string, RememberedModelEffortEntry>();
  const storage = getStorage();
  if (!storage) return map;
  try {
    const rawText = storage.getItem(MODEL_EFFORT_MEMORY_STORAGE_KEY);
    if (!rawText) return map;
    const parsed: unknown = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return map;
    const record = parsed as Record<string, unknown>;
    const rawEntries =
      record.version === 1 && record.entries && typeof record.entries === "object"
        ? (record.entries as Record<string, unknown>)
        : record;
    for (const [key, value] of Object.entries(rawEntries)) {
      if (key === "version" || !key.includes(":")) continue;
      const entry = parseEntry(value);
      if (entry) {
        map.set(key, entry);
      }
    }
  } catch {
    return map;
  }
  return map;
}

function attachStorageSync(): void {
  if (storageListenerAttached || typeof window === "undefined") return;
  storageListenerAttached = true;
  try {
    window.addEventListener("storage", (event) => {
      if (event.key === MODEL_EFFORT_MEMORY_STORAGE_KEY || event.key === null) {
        memoryCache = loadFromStorage();
      }
    });
  } catch {
    // Ignore environments without a full window event target.
  }
}

function ensureCache(): Map<string, RememberedModelEffortEntry> {
  attachStorageSync();
  if (memoryCache === null) {
    memoryCache = loadFromStorage();
  }
  return memoryCache;
}

function pruneCache(cache: Map<string, RememberedModelEffortEntry>): void {
  if (cache.size <= MAX_REMEMBERED_MODELS) return;
  const sorted = [...cache.entries()].toSorted((a, b) => a[1].updatedAt - b[1].updatedAt);
  const removeCount = cache.size - MAX_REMEMBERED_MODELS;
  for (let i = 0; i < removeCount; i++) {
    const key = sorted[i]?.[0];
    if (key !== undefined) cache.delete(key);
  }
}

function persistCache(cache: Map<string, RememberedModelEffortEntry>): void {
  const storage = getStorage();
  if (!storage) return;
  const entries: Record<string, RememberedModelEffortEntry> = {};
  for (const [key, value] of cache) {
    entries[key] = value;
  }
  const payload: StoredModelEffortMemoryPayload = { version: 1, entries };
  try {
    storage.setItem(MODEL_EFFORT_MEMORY_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Authoritative in-memory cache stays intact even when storage quota or access fails.
  }
}

export function getRememberedModelEffort(
  instanceId: string,
  modelSlug: string,
): RememberedModelEffortEntry | null {
  const trimmedInstance = instanceId.trim();
  const trimmedModel = modelSlug.trim();
  if (!trimmedInstance || !trimmedModel) return null;
  const key = makeModelEffortMemoryKey(trimmedInstance, trimmedModel);
  return ensureCache().get(key) ?? null;
}

export function rememberModelEffort(
  instanceId: string,
  modelSlug: string,
  input: {
    readonly optionId: string;
    readonly value: string | boolean;
  },
): void {
  const trimmedInstance = instanceId.trim();
  const trimmedModel = modelSlug.trim();
  const trimmedOptionId = input.optionId.trim();
  if (!trimmedInstance || !trimmedModel || !trimmedOptionId) return;
  if (typeof input.value === "string" && input.value.trim().length === 0) return;

  const cache = ensureCache();
  const key = makeModelEffortMemoryKey(trimmedInstance, trimmedModel);
  cache.set(key, {
    optionId: trimmedOptionId,
    value: typeof input.value === "string" ? input.value.trim() : input.value,
    updatedAt: Date.now(),
  });
  pruneCache(cache);
  persistCache(cache);
}

export function clearRememberedModelEffort(instanceId: string, modelSlug: string): void {
  const trimmedInstance = instanceId.trim();
  const trimmedModel = modelSlug.trim();
  if (!trimmedInstance || !trimmedModel) return;
  const cache = ensureCache();
  const key = makeModelEffortMemoryKey(trimmedInstance, trimmedModel);
  if (!cache.delete(key)) return;
  persistCache(cache);
}

export function resolveRememberedReasoningChoice(
  entry: RememberedModelEffortEntry | null,
  descriptor: ProviderOptionDescriptor | null | undefined,
): string | boolean | null {
  if (!entry || !descriptor || !isReasoningControl(descriptor)) return null;
  if (descriptor.type === "boolean") {
    return typeof entry.value === "boolean" ? entry.value : null;
  }
  if (typeof entry.value !== "string") return null;
  const choices = selectableProviderOptionChoices(descriptor);
  return choices.some((choice) => choice.id === entry.value) ? entry.value : null;
}

export function mergeRememberedEffortIntoOptions(
  currentOptions: ReadonlyArray<ProviderOptionSelection>,
  descriptor: ProviderOptionDescriptor | null | undefined,
  remembered: RememberedModelEffortEntry | null,
): ReadonlyArray<ProviderOptionSelection> {
  if (!descriptor) return currentOptions;
  const validValue = resolveRememberedReasoningChoice(remembered, descriptor);
  if (validValue === null) return currentOptions;
  const filtered = currentOptions.filter((option) => option.id !== descriptor.id);
  return [...filtered, { id: descriptor.id, value: validValue }];
}

export function publishCascadingEffortPick(event: CascadingEffortPickEvent): void {
  for (const listener of cascadingListeners) {
    listener(event);
  }
}

export function subscribeCascadingEffortPick(
  listener: (event: CascadingEffortPickEvent) => void,
): () => void {
  cascadingListeners.add(listener);
  return () => {
    cascadingListeners.delete(listener);
  };
}

export function __resetModelEffortMemoryCacheForTests(): void {
  memoryCache = null;
}
