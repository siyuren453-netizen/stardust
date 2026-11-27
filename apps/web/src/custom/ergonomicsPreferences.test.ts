import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_WALLPAPER_PREFERENCES,
  ERGONOMICS_STORAGE_KEY,
  WALLPAPER_LIMITS,
  WALLPAPER_MAX_FILE_BYTES,
  __resetErgonomicsForTests,
  clearCustomWallpaperImage,
  deriveGhostTextSuggestion,
  getCustomWallpaperImageSnapshot,
  getErgonomicsSnapshot,
  isValidWallpaperDataUrl,
  loadCustomWallpaperImage,
  reloadErgonomicsFromStorage,
  resetWallpaperPreferences,
  setCustomWallpaperImage,
  setGhostTextEnabled,
  setPerformancePreset,
  updateWallpaperPreferences,
  validateWallpaperFile,
} from "./ergonomicsPreferences";

const LEGACY_WALLPAPER_STORAGE_KEY = "stardust.custom.wallpaperImage.v1";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

interface MockIdbState {
  readonly openedNames: string[];
  readonly stores: Map<string, Map<string, unknown>>;
  abortNextWrite: boolean;
  onNextWrite?: () => void;
}

function installMockIndexedDb(): MockIdbState {
  const state: MockIdbState = {
    openedNames: [],
    stores: new Map(),
    abortNextWrite: false,
  };

  const factory = {
    open(name: string) {
      state.openedNames.push(name);
      const request: {
        result?: IDBDatabase;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };

      const db = {
        objectStoreNames: {
          contains: (storeName: string) => state.stores.has(storeName),
        },
        createObjectStore: (storeName: string) => {
          if (!state.stores.has(storeName)) {
            state.stores.set(storeName, new Map());
          }
          return {};
        },
        transaction: (storeName: string) => {
          const table = state.stores.get(storeName) ?? new Map<string, unknown>();
          state.stores.set(storeName, table);
          let hasWrite = false;
          const tx: {
            oncomplete: (() => void) | null;
            onerror: (() => void) | null;
            onabort: (() => void) | null;
            objectStore: () => {
              get: (key: string) => {
                result?: unknown;
                onsuccess: (() => void) | null;
                onerror: (() => void) | null;
              };
              put: (value: unknown, key: string) => void;
              delete: (key: string) => void;
            };
          } = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: () => ({
              get: (key: string) => {
                const req: {
                  result?: unknown;
                  onsuccess: (() => void) | null;
                  onerror: (() => void) | null;
                } = {
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  req.result = table.get(key);
                  req.onsuccess?.();
                  if (!hasWrite) tx.oncomplete?.();
                });
                return req;
              },
              put: (value: unknown, key: string) => {
                hasWrite = true;
                const onWrite = state.onNextWrite;
                delete state.onNextWrite;
                onWrite?.();
                queueMicrotask(() => {
                  if (state.abortNextWrite) {
                    state.abortNextWrite = false;
                    tx.onabort?.();
                    return;
                  }
                  table.set(key, value);
                  tx.oncomplete?.();
                });
              },
              delete: (key: string) => {
                table.delete(key);
                queueMicrotask(() => {
                  tx.oncomplete?.();
                });
              },
            }),
          };
          return tx;
        },
        close: () => {},
      } as unknown as IDBDatabase;

      request.result = db;
      queueMicrotask(() => {
        if (!state.stores.has("wallpapers")) {
          request.onupgradeneeded?.();
        }
        request.onsuccess?.();
      });

      return request as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: factory });
  return state;
}

const VALID_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const REPLACEMENT_DATA_URL = "data:image/jpeg;base64,/9j/2Q==";

const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const originalIndexedDbDescriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: createMemoryStorage(),
  });
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: undefined,
  });
  __resetErgonomicsForTests();
});

afterEach(() => {
  __resetErgonomicsForTests();
  if (originalLocalStorageDescriptor) {
    Object.defineProperty(globalThis, "localStorage", originalLocalStorageDescriptor);
  }
  if (originalIndexedDbDescriptor) {
    Object.defineProperty(globalThis, "indexedDB", originalIndexedDbDescriptor);
  } else {
    delete (globalThis as Record<string, unknown>).indexedDB;
  }
});

describe("ergonomicsPreferences", () => {
  it("defaults all ergonomics enhancements to off or full native visuals", () => {
    const prefs = getErgonomicsSnapshot();
    expect(prefs.ghostTextEnabled).toBe(false);
    expect(prefs.performancePreset).toBe("full");
    expect(prefs.wallpaper).toEqual(DEFAULT_WALLPAPER_PREFERENCES);
    expect(prefs.wallpaper.enabled).toBe(false);
    expect(prefs.wallpaper.hasCustomImage).toBe(false);
  });

  it("toggles ghost text and switches performance presets reversibly", () => {
    setGhostTextEnabled(true);
    expect(getErgonomicsSnapshot().ghostTextEnabled).toBe(true);
    setGhostTextEnabled(false);
    expect(getErgonomicsSnapshot().ghostTextEnabled).toBe(false);

    setPerformancePreset("focus");
    expect(getErgonomicsSnapshot().performancePreset).toBe("focus");
    setPerformancePreset("quiet");
    expect(getErgonomicsSnapshot().performancePreset).toBe("quiet");
    setPerformancePreset("full");
    expect(getErgonomicsSnapshot().performancePreset).toBe("full");
  });

  it("clamps wallpaper tuning parameters and keeps legacy wallpaper when IndexedDB is unavailable", async () => {
    localStorage.setItem(
      ERGONOMICS_STORAGE_KEY,
      JSON.stringify({
        ghostTextEnabled: true,
        performancePreset: "quiet",
        wallpaper: {
          enabled: true,
          opacity: 999,
          blurPx: -20,
          scrimOpacity: 120,
          hasCustomImage: true,
        },
      }),
    );
    localStorage.setItem(LEGACY_WALLPAPER_STORAGE_KEY, VALID_PNG_DATA_URL);

    const reloaded = reloadErgonomicsFromStorage();
    expect(reloaded.ghostTextEnabled).toBe(true);
    expect(reloaded.performancePreset).toBe("quiet");
    expect(reloaded.wallpaper.opacity).toBe(WALLPAPER_LIMITS.opacityMax);
    expect(reloaded.wallpaper.blurPx).toBe(WALLPAPER_LIMITS.blurMin);
    expect(reloaded.wallpaper.scrimOpacity).toBe(WALLPAPER_LIMITS.scrimMax);
    expect(await loadCustomWallpaperImage()).toBe(VALID_PNG_DATA_URL);
    expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBe(VALID_PNG_DATA_URL);
    expect(getCustomWallpaperImageSnapshot()).toBe(VALID_PNG_DATA_URL);

    const clampedLow = updateWallpaperPreferences({
      opacity: 1,
      blurPx: 42,
      scrimOpacity: -5,
    });
    expect(clampedLow.wallpaper.opacity).toBe(WALLPAPER_LIMITS.opacityMin);
    expect(clampedLow.wallpaper.blurPx).toBe(WALLPAPER_LIMITS.blurMax);
    expect(clampedLow.wallpaper.scrimOpacity).toBe(WALLPAPER_LIMITS.scrimMin);

    const reset = resetWallpaperPreferences();
    expect(reset.wallpaper.opacity).toBe(DEFAULT_WALLPAPER_PREFERENCES.opacity);
    expect(reset.wallpaper.blurPx).toBe(DEFAULT_WALLPAPER_PREFERENCES.blurPx);
    expect(reset.wallpaper.scrimOpacity).toBe(DEFAULT_WALLPAPER_PREFERENCES.scrimOpacity);
    expect(reset.wallpaper.hasCustomImage).toBe(true);
  });

  it("never stores wallpaper DataURL in localStorage and supports save, read, and clear", async () => {
    expect(validateWallpaperFile({ type: "image/png", size: 1024 })).toEqual({ ok: true });
    expect(validateWallpaperFile({ type: "image/svg+xml", size: 1024 })).toEqual({
      ok: false,
      reason: "invalid_type",
    });
    expect(
      validateWallpaperFile({ type: "image/jpeg", size: WALLPAPER_MAX_FILE_BYTES + 1 }),
    ).toEqual({
      ok: false,
      reason: "too_large",
    });

    expect(isValidWallpaperDataUrl(VALID_PNG_DATA_URL)).toBe(true);
    expect(isValidWallpaperDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")).toBe(false);

    expect(await setCustomWallpaperImage("javascript:alert(1)")).toEqual({
      ok: false,
      reason: "invalid_type",
    });

    expect(await setCustomWallpaperImage(VALID_PNG_DATA_URL)).toEqual({ ok: true });

    // Confirm zero DataURL bytes are written anywhere in localStorage.
    expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBeNull();
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      const value = key ? (localStorage.getItem(key) ?? "") : "";
      expect(value).not.toContain("data:image/");
    }

    expect(getCustomWallpaperImageSnapshot()).toBe(VALID_PNG_DATA_URL);
    expect(await loadCustomWallpaperImage({ force: true })).toBe(VALID_PNG_DATA_URL);
    expect(getErgonomicsSnapshot().wallpaper.hasCustomImage).toBe(true);
    expect(getErgonomicsSnapshot().wallpaper.enabled).toBe(true);

    await clearCustomWallpaperImage();
    expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBeNull();
    expect(getCustomWallpaperImageSnapshot()).toBeNull();
    expect(await loadCustomWallpaperImage({ force: true })).toBeNull();
    expect(getErgonomicsSnapshot().wallpaper.hasCustomImage).toBe(false);
    expect(getErgonomicsSnapshot().wallpaper.enabled).toBe(false);
  });

  it("persists wallpaper DataURL in IndexedDB (stardust-custom-media/wallpapers/active) and migrates legacy localStorage", async () => {
    const state = installMockIndexedDb();
    __resetErgonomicsForTests();

    localStorage.setItem(LEGACY_WALLPAPER_STORAGE_KEY, VALID_PNG_DATA_URL);
    const migrated = await loadCustomWallpaperImage();
    expect(migrated).toBe(VALID_PNG_DATA_URL);
    expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBeNull();
    expect(state.openedNames).toContain("stardust-custom-media");
    expect(state.stores.get("wallpapers")?.get("active")).toBe(VALID_PNG_DATA_URL);

    // Clear and re-save through IndexedDB without touching localStorage.
    await clearCustomWallpaperImage();
    expect(state.stores.get("wallpapers")?.get("active")).toBeUndefined();
    expect(await loadCustomWallpaperImage({ force: true })).toBeNull();

    expect(await setCustomWallpaperImage(VALID_PNG_DATA_URL)).toEqual({ ok: true });
    expect(state.stores.get("wallpapers")?.get("active")).toBe(VALID_PNG_DATA_URL);
    expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBeNull();
    expect(await loadCustomWallpaperImage({ force: true })).toBe(VALID_PNG_DATA_URL);
  });

  it.each(["load", "reload"])(
    "retries legacy wallpaper migration after an aborted %s",
    async (entry) => {
      const state = installMockIndexedDb();
      state.abortNextWrite = true;
      localStorage.setItem(LEGACY_WALLPAPER_STORAGE_KEY, VALID_PNG_DATA_URL);

      if (entry === "reload") reloadErgonomicsFromStorage();
      const loading = loadCustomWallpaperImage();
      expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBe(VALID_PNG_DATA_URL);
      expect(await loading).toBe(VALID_PNG_DATA_URL);
      expect(state.stores.get("wallpapers")?.get("active")).toBeUndefined();
      expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBe(VALID_PNG_DATA_URL);

      expect(await loadCustomWallpaperImage()).toBe(VALID_PNG_DATA_URL);
      expect(state.stores.get("wallpapers")?.get("active")).toBe(VALID_PNG_DATA_URL);
      expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBeNull();
    },
  );

  it("keeps the existing IndexedDB image when reloading with a legacy image", async () => {
    const state = installMockIndexedDb();
    expect(await setCustomWallpaperImage(REPLACEMENT_DATA_URL)).toEqual({ ok: true });
    __resetErgonomicsForTests();
    localStorage.setItem(LEGACY_WALLPAPER_STORAGE_KEY, VALID_PNG_DATA_URL);
    reloadErgonomicsFromStorage();

    expect(await loadCustomWallpaperImage()).toBe(REPLACEMENT_DATA_URL);
    expect(state.stores.get("wallpapers")?.get("active")).toBe(REPLACEMENT_DATA_URL);
    expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBeNull();
  });

  it.each(["replace", "clear"])(
    "preserves a concurrent %s after migration starts writing",
    async (action) => {
      const state = installMockIndexedDb();
      localStorage.setItem(LEGACY_WALLPAPER_STORAGE_KEY, VALID_PNG_DATA_URL);
      const writeStarted = new Promise<void>((resolve) => {
        state.onNextWrite = resolve;
      });
      const migrating = loadCustomWallpaperImage();
      await writeStarted;
      expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBe(VALID_PNG_DATA_URL);

      const changing =
        action === "replace"
          ? setCustomWallpaperImage(REPLACEMENT_DATA_URL)
          : clearCustomWallpaperImage();
      const loading = loadCustomWallpaperImage({ force: true });
      await Promise.all([migrating, changing]);

      const expected = action === "replace" ? REPLACEMENT_DATA_URL : null;
      expect(await loading).toBe(expected);
      expect(getCustomWallpaperImageSnapshot()).toBe(expected);
      expect(state.stores.get("wallpapers")?.get("active") ?? null).toBe(expected);
      expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBeNull();
    },
  );

  it("keeps the old image when its replacement fails to save", async () => {
    const state = installMockIndexedDb();
    localStorage.setItem(LEGACY_WALLPAPER_STORAGE_KEY, VALID_PNG_DATA_URL);
    state.abortNextWrite = true;

    expect(await setCustomWallpaperImage(REPLACEMENT_DATA_URL)).toEqual({
      ok: false,
      reason: "storage_quota",
    });
    expect(localStorage.getItem(LEGACY_WALLPAPER_STORAGE_KEY)).toBe(VALID_PNG_DATA_URL);
    expect(await loadCustomWallpaperImage()).toBe(VALID_PNG_DATA_URL);
  });
});

describe("deriveGhostTextSuggestion", () => {
  it("returns null when there is no assistant text and no pending error", () => {
    expect(deriveGhostTextSuggestion({ lastAssistantText: "", locale: "zh-CN" })).toBeNull();
    expect(deriveGhostTextSuggestion({ lastAssistantText: "好的", locale: "zh-CN" })).toBeNull();
  });

  it("prioritizes pending error recovery suggestions", () => {
    const zh = deriveGhostTextSuggestion({
      lastAssistantText: "已更新按钮样式",
      hasPendingError: true,
      locale: "zh-CN",
    });
    const en = deriveGhostTextSuggestion({
      lastAssistantText: "Updated button style",
      hasPendingError: true,
      locale: "en",
    });
    expect(zh).toContain("报错");
    expect(en).toContain("error");
  });

  it("derives context-appropriate suggestions for code changes, plans, writing, and questions", () => {
    expect(
      deriveGhostTextSuggestion({
        lastAssistantText: "我已经修改了 Sidebar.tsx：\n```ts\nconst ok = true;\n```",
        locale: "zh-CN",
      }),
    ).toContain("测试");

    expect(
      deriveGhostTextSuggestion({
        lastAssistantText: "这里有两个方案对比，推荐方案一：改动面最小且易维护。",
        locale: "zh-CN",
      }),
    ).toContain("推荐的方案");

    expect(
      deriveGhostTextSuggestion({
        lastAssistantText: "我已经帮你把这段论文摘要润色了一版，逻辑更连贯。",
        locale: "zh-CN",
      }),
    ).toContain("精简");

    expect(
      deriveGhostTextSuggestion({
        lastAssistantText: "Would you like me to proceed with this cleanup?",
        locale: "en",
      }),
    ).toContain("go ahead");
  });
});
