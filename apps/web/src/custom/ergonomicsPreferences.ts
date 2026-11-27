import { useSyncExternalStore } from "react";

import { readUiLocale, type UiLocale } from "~/i18n";
import { GHOST_TEXT_REPLY_PATTERNS, ergonomicsText } from "./i18n/ergonomicsText";

export const ERGONOMICS_STORAGE_KEY = "stardust.custom.ergonomics.v1";
const LEGACY_WALLPAPER_IMAGE_STORAGE_KEY = "stardust.custom.wallpaperImage.v1";

const WALLPAPER_IDB_NAME = "stardust-custom-media";
const WALLPAPER_IDB_VERSION = 1;
const WALLPAPER_IDB_STORE = "wallpapers";
const WALLPAPER_IDB_ACTIVE_KEY = "active";

export const WALLPAPER_MAX_FILE_BYTES = 3 * 1024 * 1024;
export const WALLPAPER_LIMITS = Object.freeze({
  opacityMin: 5,
  opacityMax: 60,
  blurMin: 0,
  blurMax: 16,
  scrimMin: 0,
  scrimMax: 75,
});

const WALLPAPER_ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const WALLPAPER_DATA_URL_PATTERN =
  /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/;

export type PerformancePreset = "full" | "focus" | "quiet";

const VALID_PERFORMANCE_PRESETS: ReadonlySet<PerformancePreset> = new Set([
  "full",
  "focus",
  "quiet",
]);

interface CustomWallpaperPreferences {
  readonly enabled: boolean;
  readonly opacity: number;
  readonly blurPx: number;
  readonly scrimOpacity: number;
  readonly hasCustomImage: boolean;
}

interface ErgonomicsPreferences {
  readonly ghostTextEnabled: boolean;
  readonly performancePreset: PerformancePreset;
  readonly wallpaper: CustomWallpaperPreferences;
}

export const DEFAULT_WALLPAPER_PREFERENCES: CustomWallpaperPreferences = Object.freeze({
  enabled: false,
  opacity: 22,
  blurPx: 4,
  scrimOpacity: 35,
  hasCustomImage: false,
});

const DEFAULT_ERGONOMICS_PREFERENCES: ErgonomicsPreferences = Object.freeze({
  ghostTextEnabled: false,
  performancePreset: "full",
  wallpaper: DEFAULT_WALLPAPER_PREFERENCES,
});

const prefListeners = new Set<() => void>();
const imageListeners = new Set<() => void>();

let cachedPreferences: ErgonomicsPreferences | null = null;
let cachedStorageRaw: string | null | undefined;
let cachedWallpaperImage: string | null = null;
let memoryFallbackWallpaperImage: string | null = null;
let wallpaperHydrated = false;
let wallpaperHydrationPromise: Promise<string | null> | null = null;
let wallpaperMutationPromise: Promise<unknown> | null = null;
let wallpaperMutationEpoch = 0;
let storageListenerAttached = false;

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function isValidWallpaperDataUrl(value: unknown): value is string {
  return typeof value === "string" && WALLPAPER_DATA_URL_PATTERN.test(value.trim());
}

type WallpaperFileValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "invalid_type" | "too_large" };

export function validateWallpaperFile(file: {
  readonly type: string;
  readonly size: number;
}): WallpaperFileValidationResult {
  const mime = file.type.trim().toLowerCase();
  if (!WALLPAPER_ALLOWED_MIME_TYPES.has(mime)) {
    return { ok: false, reason: "invalid_type" };
  }
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > WALLPAPER_MAX_FILE_BYTES) {
    return { ok: false, reason: "too_large" };
  }
  return { ok: true };
}

function readStorageKey(key: string): string | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageKey(key: string, value: string): boolean {
  if (typeof localStorage === "undefined") {
    return false;
  }
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function removeStorageKey(key: string): void {
  if (typeof localStorage === "undefined") {
    return;
  }
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage removal errors in restricted environments.
  }
}

function removeLegacyWallpaperIfUnchanged(raw: string | null): void {
  if (raw !== null && readStorageKey(LEGACY_WALLPAPER_IMAGE_STORAGE_KEY) === raw) {
    removeStorageKey(LEGACY_WALLPAPER_IMAGE_STORAGE_KEY);
  }
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined" && typeof indexedDB.open === "function";
}

function openWallpaperDatabase(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(WALLPAPER_IDB_NAME, WALLPAPER_IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(WALLPAPER_IDB_STORE)) {
          db.createObjectStore(WALLPAPER_IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readWallpaperFromMediaStore(
  legacyRaw: string | null,
  epoch: number,
): Promise<string | null> {
  const legacyImage = isValidWallpaperDataUrl(legacyRaw) ? legacyRaw.trim() : null;
  const fallback = () =>
    memoryFallbackWallpaperImage ??
    (readStorageKey(LEGACY_WALLPAPER_IMAGE_STORAGE_KEY) === legacyRaw ? legacyImage : null);
  const db = await openWallpaperDatabase();
  if (!db) {
    return fallback();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // Ignore close errors.
      }
      resolve(value);
    };
    try {
      // Check for an existing image in the transaction that would install the legacy one.
      const tx = db.transaction(
        WALLPAPER_IDB_STORE,
        legacyImage === null ? "readonly" : "readwrite",
      );
      const store = tx.objectStore(WALLPAPER_IDB_STORE);
      const req = store.get(WALLPAPER_IDB_ACTIVE_KEY);
      let image: string | null = null;
      req.onsuccess = () => {
        if (epoch !== wallpaperMutationEpoch) return;
        if (isValidWallpaperDataUrl(req.result)) {
          image = req.result.trim();
        } else if (
          legacyImage !== null &&
          readStorageKey(LEGACY_WALLPAPER_IMAGE_STORAGE_KEY) === legacyRaw
        ) {
          store.put(legacyImage, WALLPAPER_IDB_ACTIVE_KEY);
          image = legacyImage;
        }
      };
      tx.oncomplete = () => {
        if (image !== null && epoch === wallpaperMutationEpoch) {
          removeLegacyWallpaperIfUnchanged(legacyRaw);
        }
        finish(image);
      };
      tx.onerror = () => finish(fallback());
      tx.onabort = () => finish(fallback());
    } catch {
      finish(fallback());
    }
  });
}

async function writeWallpaperToMediaStore(dataUrl: string): Promise<boolean> {
  if (!hasIndexedDb()) {
    memoryFallbackWallpaperImage = dataUrl;
    return true;
  }
  const db = await openWallpaperDatabase();
  if (!db) {
    return false;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // Ignore close errors.
      }
      resolve(ok);
    };
    try {
      const tx = db.transaction(WALLPAPER_IDB_STORE, "readwrite");
      const store = tx.objectStore(WALLPAPER_IDB_STORE);
      store.put(dataUrl, WALLPAPER_IDB_ACTIVE_KEY);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

async function deleteWallpaperFromMediaStore(): Promise<void> {
  memoryFallbackWallpaperImage = null;
  if (!hasIndexedDb()) {
    return;
  }
  const db = await openWallpaperDatabase();
  if (!db) {
    return;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // Ignore close errors.
      }
      resolve();
    };
    try {
      const tx = db.transaction(WALLPAPER_IDB_STORE, "readwrite");
      const store = tx.objectStore(WALLPAPER_IDB_STORE);
      store.delete(WALLPAPER_IDB_ACTIVE_KEY);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

function parseWallpaperPreferences(raw: unknown): CustomWallpaperPreferences {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return DEFAULT_WALLPAPER_PREFERENCES;
  }
  const record = raw as Record<string, unknown>;
  const hasCustomImage =
    typeof record.hasCustomImage === "boolean"
      ? record.hasCustomImage
      : DEFAULT_WALLPAPER_PREFERENCES.hasCustomImage;
  const enabled = typeof record.enabled === "boolean" ? record.enabled : false;
  return Object.freeze({
    enabled: hasCustomImage && enabled,
    opacity: clampInteger(
      record.opacity,
      WALLPAPER_LIMITS.opacityMin,
      WALLPAPER_LIMITS.opacityMax,
      DEFAULT_WALLPAPER_PREFERENCES.opacity,
    ),
    blurPx: clampInteger(
      record.blurPx,
      WALLPAPER_LIMITS.blurMin,
      WALLPAPER_LIMITS.blurMax,
      DEFAULT_WALLPAPER_PREFERENCES.blurPx,
    ),
    scrimOpacity: clampInteger(
      record.scrimOpacity,
      WALLPAPER_LIMITS.scrimMin,
      WALLPAPER_LIMITS.scrimMax,
      DEFAULT_WALLPAPER_PREFERENCES.scrimOpacity,
    ),
    hasCustomImage,
  });
}

function parseErgonomicsPreferences(raw: string | null): ErgonomicsPreferences {
  if (raw === null || raw.trim().length === 0) {
    return DEFAULT_ERGONOMICS_PREFERENCES;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_ERGONOMICS_PREFERENCES;
    }
    const record = parsed as Record<string, unknown>;
    const performancePreset: PerformancePreset =
      typeof record.performancePreset === "string" &&
      VALID_PERFORMANCE_PRESETS.has(record.performancePreset as PerformancePreset)
        ? (record.performancePreset as PerformancePreset)
        : DEFAULT_ERGONOMICS_PREFERENCES.performancePreset;
    return Object.freeze({
      ghostTextEnabled:
        typeof record.ghostTextEnabled === "boolean"
          ? record.ghostTextEnabled
          : DEFAULT_ERGONOMICS_PREFERENCES.ghostTextEnabled,
      performancePreset,
      wallpaper: parseWallpaperPreferences(record.wallpaper),
    });
  } catch {
    return DEFAULT_ERGONOMICS_PREFERENCES;
  }
}

function emitPreferenceChange(): void {
  for (const listener of prefListeners) {
    listener();
  }
}

function emitImageChange(): void {
  for (const listener of imageListeners) {
    listener();
  }
}

function updateCachedWallpaperImage(next: string | null): void {
  const changed = next !== cachedWallpaperImage;
  cachedWallpaperImage = next;
  wallpaperHydrated = true;
  if (changed) {
    emitImageChange();
  }
}

export function applyPerformancePresetToDocument(preset: PerformancePreset): void {
  if (typeof document === "undefined" || !document.documentElement) {
    return;
  }
  document.documentElement.dataset.stardustPerf = preset;
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key === null || event.key === ERGONOMICS_STORAGE_KEY) {
    const nextRaw = event.key === null ? readStorageKey(ERGONOMICS_STORAGE_KEY) : event.newValue;
    if (nextRaw !== cachedStorageRaw || cachedPreferences === null) {
      cachedStorageRaw = nextRaw;
      cachedPreferences = parseErgonomicsPreferences(nextRaw);
      applyPerformancePresetToDocument(cachedPreferences.performancePreset);
      emitPreferenceChange();
      void loadCustomWallpaperImage({ force: true });
    }
  }
  if (event.key === LEGACY_WALLPAPER_IMAGE_STORAGE_KEY && event.newValue !== null) {
    void loadCustomWallpaperImage({ force: true });
  }
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") {
    return;
  }
  if (typeof window.addEventListener !== "function") {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  storageListenerAttached = true;
}

function commitPreferences(next: ErgonomicsPreferences): ErgonomicsPreferences {
  const normalized: ErgonomicsPreferences = Object.freeze({
    ghostTextEnabled: next.ghostTextEnabled,
    performancePreset: VALID_PERFORMANCE_PRESETS.has(next.performancePreset)
      ? next.performancePreset
      : "full",
    wallpaper: parseWallpaperPreferences(next.wallpaper),
  });
  const serialized = JSON.stringify(normalized);
  if (cachedPreferences !== null && serialized === JSON.stringify(cachedPreferences)) {
    return cachedPreferences;
  }
  cachedPreferences = normalized;
  if (writeStorageKey(ERGONOMICS_STORAGE_KEY, serialized)) {
    cachedStorageRaw = serialized;
  }
  applyPerformancePresetToDocument(normalized.performancePreset);
  emitPreferenceChange();
  return normalized;
}

export function getErgonomicsSnapshot(): ErgonomicsPreferences {
  if (cachedPreferences !== null) {
    return cachedPreferences;
  }
  const raw = readStorageKey(ERGONOMICS_STORAGE_KEY);
  cachedStorageRaw = raw;
  cachedPreferences = parseErgonomicsPreferences(raw);
  return cachedPreferences;
}

export function reloadErgonomicsFromStorage(): ErgonomicsPreferences {
  const raw = readStorageKey(ERGONOMICS_STORAGE_KEY);
  cachedStorageRaw = raw;
  cachedPreferences = parseErgonomicsPreferences(raw);
  if (isValidWallpaperDataUrl(readStorageKey(LEGACY_WALLPAPER_IMAGE_STORAGE_KEY))) {
    void loadCustomWallpaperImage();
  }
  applyPerformancePresetToDocument(cachedPreferences.performancePreset);
  emitPreferenceChange();
  return cachedPreferences;
}

function subscribeErgonomicsPreferences(listener: () => void): () => void {
  ensureStorageListener();
  prefListeners.add(listener);
  return () => {
    prefListeners.delete(listener);
  };
}

export function useErgonomicsPreferences(): ErgonomicsPreferences {
  return useSyncExternalStore(
    subscribeErgonomicsPreferences,
    getErgonomicsSnapshot,
    () => DEFAULT_ERGONOMICS_PREFERENCES,
  );
}

export async function loadCustomWallpaperImage(options?: {
  readonly force?: boolean;
}): Promise<string | null> {
  if (wallpaperMutationPromise !== null) {
    await wallpaperMutationPromise;
    return loadCustomWallpaperImage(options);
  }
  const force = options?.force === true;
  const legacyRaw = readStorageKey(LEGACY_WALLPAPER_IMAGE_STORAGE_KEY);

  if (!force && wallpaperHydrationPromise !== null) {
    return wallpaperHydrationPromise;
  }
  if (!force && wallpaperHydrated && !isValidWallpaperDataUrl(legacyRaw)) {
    return cachedWallpaperImage;
  }

  const startEpoch = wallpaperMutationEpoch;
  const pending = (async () => {
    const stored = await readWallpaperFromMediaStore(legacyRaw, startEpoch);
    if (startEpoch !== wallpaperMutationEpoch) {
      return cachedWallpaperImage;
    }
    updateCachedWallpaperImage(stored);
    return stored;
  })();

  wallpaperHydrationPromise = pending;
  try {
    return await pending;
  } finally {
    if (wallpaperHydrationPromise === pending) {
      wallpaperHydrationPromise = null;
    }
  }
}

export function getCustomWallpaperImageSnapshot(): string | null {
  return cachedWallpaperImage;
}

function subscribeCustomWallpaperImage(listener: () => void): () => void {
  ensureStorageListener();
  imageListeners.add(listener);
  if (!wallpaperHydrated) {
    void loadCustomWallpaperImage();
  }
  return () => {
    imageListeners.delete(listener);
  };
}

export function useCustomWallpaperImage(): string | null {
  return useSyncExternalStore(
    subscribeCustomWallpaperImage,
    getCustomWallpaperImageSnapshot,
    () => null,
  );
}

export function setGhostTextEnabled(ghostTextEnabled: boolean): ErgonomicsPreferences {
  const current = getErgonomicsSnapshot();
  if (current.ghostTextEnabled === ghostTextEnabled) {
    return current;
  }
  return commitPreferences({
    ...current,
    ghostTextEnabled,
  });
}

export function setPerformancePreset(performancePreset: PerformancePreset): ErgonomicsPreferences {
  const current = getErgonomicsSnapshot();
  if (!VALID_PERFORMANCE_PRESETS.has(performancePreset)) {
    return current;
  }
  if (current.performancePreset === performancePreset) {
    applyPerformancePresetToDocument(performancePreset);
    return current;
  }
  return commitPreferences({
    ...current,
    performancePreset,
  });
}

export function updateWallpaperPreferences(
  patch: Partial<
    Pick<CustomWallpaperPreferences, "enabled" | "opacity" | "blurPx" | "scrimOpacity">
  >,
): ErgonomicsPreferences {
  const current = getErgonomicsSnapshot();
  return commitPreferences({
    ...current,
    wallpaper: {
      ...current.wallpaper,
      ...patch,
    },
  });
}

export function resetWallpaperPreferences(): ErgonomicsPreferences {
  const current = getErgonomicsSnapshot();
  return commitPreferences({
    ...current,
    wallpaper: {
      ...DEFAULT_WALLPAPER_PREFERENCES,
      enabled: current.wallpaper.hasCustomImage && current.wallpaper.enabled,
      hasCustomImage: current.wallpaper.hasCustomImage,
    },
  });
}

type SaveWallpaperImageResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "invalid_type" | "storage_quota" };

export async function setCustomWallpaperImage(dataUrl: string): Promise<SaveWallpaperImageResult> {
  if (!isValidWallpaperDataUrl(dataUrl)) {
    return { ok: false, reason: "invalid_type" };
  }
  const trimmed = dataUrl.trim();
  const legacyRaw = readStorageKey(LEGACY_WALLPAPER_IMAGE_STORAGE_KEY);
  const writeEpoch = ++wallpaperMutationEpoch;

  const writing = writeWallpaperToMediaStore(trimmed);
  wallpaperMutationPromise = writing;
  const wrote = await writing;
  if (wallpaperMutationPromise === writing) wallpaperMutationPromise = null;
  if (!wrote) {
    return { ok: false, reason: "storage_quota" };
  }
  if (writeEpoch !== wallpaperMutationEpoch) {
    return { ok: true };
  }

  if (hasIndexedDb()) removeLegacyWallpaperIfUnchanged(legacyRaw);
  updateCachedWallpaperImage(trimmed);
  const current = getErgonomicsSnapshot();
  commitPreferences({
    ...current,
    wallpaper: {
      ...current.wallpaper,
      hasCustomImage: true,
      enabled: true,
    },
  });
  return { ok: true };
}

export async function clearCustomWallpaperImage(): Promise<ErgonomicsPreferences> {
  wallpaperMutationEpoch += 1;
  removeStorageKey(LEGACY_WALLPAPER_IMAGE_STORAGE_KEY);
  const deleting = deleteWallpaperFromMediaStore();
  wallpaperMutationPromise = deleting;
  updateCachedWallpaperImage(null);
  const current = getErgonomicsSnapshot();
  const next = commitPreferences({
    ...current,
    wallpaper: {
      ...current.wallpaper,
      hasCustomImage: false,
      enabled: false,
    },
  });
  await deleting;
  if (wallpaperMutationPromise === deleting) wallpaperMutationPromise = null;
  return next;
}

interface GhostTextSuggestionInput {
  readonly lastAssistantText: string | null | undefined;
  readonly hasPendingError?: boolean | undefined;
  readonly locale?: UiLocale | undefined;
}

const MIN_SUBSTANTIAL_REPLY_LENGTH = 24;

export function deriveGhostTextSuggestion(input: GhostTextSuggestionInput): string | null {
  const locale = input.locale ?? readUiLocale();
  if (input.hasPendingError) {
    return ergonomicsText("Ghost suggestion pending error", undefined, locale);
  }
  const text = (input.lastAssistantText ?? "").trim();
  if (text.length === 0) {
    return null;
  }
  if (GHOST_TEXT_REPLY_PATTERNS.errorReply.test(text)) {
    return ergonomicsText("Ghost suggestion error reply", undefined, locale);
  }
  if (GHOST_TEXT_REPLY_PATTERNS.codeChange.test(text)) {
    return ergonomicsText("Ghost suggestion code change", undefined, locale);
  }
  if (GHOST_TEXT_REPLY_PATTERNS.planAnalysis.test(text)) {
    return ergonomicsText("Ghost suggestion plan", undefined, locale);
  }
  if (GHOST_TEXT_REPLY_PATTERNS.writingPolish.test(text)) {
    return ergonomicsText("Ghost suggestion writing", undefined, locale);
  }
  if (GHOST_TEXT_REPLY_PATTERNS.confirmQuestion.test(text)) {
    return ergonomicsText("Ghost suggestion confirm", undefined, locale);
  }
  if (text.length >= MIN_SUBSTANTIAL_REPLY_LENGTH) {
    return ergonomicsText("Ghost suggestion general", undefined, locale);
  }
  return null;
}

export function __resetErgonomicsForTests(): void {
  cachedPreferences = null;
  cachedStorageRaw = undefined;
  cachedWallpaperImage = null;
  memoryFallbackWallpaperImage = null;
  wallpaperHydrated = false;
  wallpaperHydrationPromise = null;
  wallpaperMutationPromise = null;
  wallpaperMutationEpoch = 0;
  prefListeners.clear();
  imageListeners.clear();
  if (storageListenerAttached && typeof window !== "undefined") {
    if (typeof window.removeEventListener === "function") {
      window.removeEventListener("storage", handleStorageEvent);
    }
  }
  storageListenerAttached = false;
  if (typeof document !== "undefined" && document.documentElement) {
    delete document.documentElement.dataset.stardustPerf;
  }
}
