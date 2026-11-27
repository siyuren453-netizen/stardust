import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  __resetPersonalPreferencesCacheForTests,
  addQuickPrompt,
  appendPromptText,
  DEFAULT_PERSONAL_PREFERENCES,
  DEFAULT_QUICK_PROMPTS,
  deleteQuickPrompt,
  getPersonalPreferencesSnapshot,
  PERSONAL_PREFERENCES_STORAGE_KEY,
  resetQuickPrompts,
  setActiveOnlyFilter,
  setCompactSettings,
  setCompactSidebar,
  setShowSidebarQuickBar,
  subscribePersonalPreferences,
  updateQuickPrompt,
} from "./personalPreferences";
import { customText } from "./i18n/customText";

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.get(key) ?? null;
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

describe("personalPreferences", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createMemoryStorage());
    __resetPersonalPreferencesCacheForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    __resetPersonalPreferencesCacheForTests();
  });

  it("returns expected defaults when storage is empty", () => {
    const snapshot = getPersonalPreferencesSnapshot();
    expect(snapshot).toEqual(DEFAULT_PERSONAL_PREFERENCES);
    expect(snapshot.compactSidebar).toBe(true);
    expect(snapshot.compactSettings).toBe(true);
    expect(snapshot.showSidebarQuickBar).toBe(true);
    expect(snapshot.activeOnlyFilter).toBe(false);
    expect(snapshot.quickPrompts).toHaveLength(4);
    expect(snapshot.quickPrompts.map((item) => item.title)).toEqual([
      "排查 Bug 找根因",
      "改论文降 AI 味",
      "数据分析与画图",
      "改动自查与收尾",
    ]);
  });

  it("persists preference toggles and reloads them cleanly", () => {
    setCompactSidebar(false);
    setCompactSettings(false);
    setShowSidebarQuickBar(false);
    setActiveOnlyFilter(true);

    __resetPersonalPreferencesCacheForTests();
    const reloaded = getPersonalPreferencesSnapshot();
    expect(reloaded.compactSidebar).toBe(false);
    expect(reloaded.compactSettings).toBe(false);
    expect(reloaded.showSidebarQuickBar).toBe(false);
    expect(reloaded.activeOnlyFilter).toBe(true);
  });

  it("keeps updated in-memory state when localStorage.setItem throws", () => {
    const baseStorage = createMemoryStorage();
    baseStorage.setItem(
      PERSONAL_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        compactSidebar: true,
        compactSettings: true,
        showSidebarQuickBar: true,
        activeOnlyFilter: false,
        quickPrompts: DEFAULT_QUICK_PROMPTS,
      }),
    );
    const getItemSpy = vi.fn((key: string) => baseStorage.getItem(key));
    const failingStorage: Storage = {
      ...baseStorage,
      get length() {
        return baseStorage.length;
      },
      getItem: getItemSpy,
      setItem() {
        throw new Error("QuotaExceededError");
      },
    };
    vi.stubGlobal("localStorage", failingStorage);
    __resetPersonalPreferencesCacheForTests();

    const initial = getPersonalPreferencesSnapshot();
    expect(initial.compactSidebar).toBe(true);
    expect(getItemSpy).toHaveBeenCalledTimes(1);

    setCompactSidebar(false);
    setActiveOnlyFilter(true);
    const created = addQuickPrompt({
      title: "仅内存保留",
      tag: "测试",
      content: "写入失败时仍需在内存中生效",
    });
    expect(created).not.toBeNull();

    // Repeated reads stay served from the authoritative in-memory cache without reverting to stale storage.
    const next = getPersonalPreferencesSnapshot();
    expect(next.compactSidebar).toBe(false);
    expect(next.activeOnlyFilter).toBe(true);
    expect(next.quickPrompts[0]).toEqual(created);
    expect(getPersonalPreferencesSnapshot()).toBe(next);
    expect(getItemSpy).toHaveBeenCalledTimes(1);
  });

  it("syncs updates from cross-tab storage events", () => {
    const listeners = new Map<string, Set<(event: StorageEvent) => void>>();
    const mockWindow = {
      addEventListener(type: string, handler: (event: StorageEvent) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(handler);
        listeners.set(type, set);
      },
      removeEventListener(type: string, handler: (event: StorageEvent) => void) {
        listeners.get(type)?.delete(handler);
      },
    };
    vi.stubGlobal("window", mockWindow);
    __resetPersonalPreferencesCacheForTests();

    const subscriber = vi.fn();
    const unsubscribe = subscribePersonalPreferences(subscriber);
    expect(getPersonalPreferencesSnapshot().compactSidebar).toBe(true);

    const nextPayload = JSON.stringify({
      ...DEFAULT_PERSONAL_PREFERENCES,
      compactSidebar: false,
      activeOnlyFilter: true,
    });
    for (const handler of listeners.get("storage") ?? []) {
      handler({
        key: PERSONAL_PREFERENCES_STORAGE_KEY,
        newValue: nextPayload,
      } as StorageEvent);
    }

    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(getPersonalPreferencesSnapshot().compactSidebar).toBe(false);
    expect(getPersonalPreferencesSnapshot().activeOnlyFilter).toBe(true);

    // Removing the key in another tab restores defaults.
    for (const handler of listeners.get("storage") ?? []) {
      handler({
        key: PERSONAL_PREFERENCES_STORAGE_KEY,
        newValue: null,
      } as StorageEvent);
    }

    expect(subscriber).toHaveBeenCalledTimes(2);
    expect(getPersonalPreferencesSnapshot()).toEqual(DEFAULT_PERSONAL_PREFERENCES);
    unsubscribe();
  });

  it("falls back safely when storage holds corrupted JSON or bad fields", () => {
    localStorage.setItem(PERSONAL_PREFERENCES_STORAGE_KEY, "{broken json");
    __resetPersonalPreferencesCacheForTests();
    expect(getPersonalPreferencesSnapshot()).toEqual(DEFAULT_PERSONAL_PREFERENCES);

    localStorage.setItem(
      PERSONAL_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        compactSidebar: "invalid",
        compactSettings: false,
        quickPrompts: [{ id: "ok", title: "  自定义  ", tag: " 常用 ", content: "  内容  " }, {}],
      }),
    );
    __resetPersonalPreferencesCacheForTests();
    const parsed = getPersonalPreferencesSnapshot();
    expect(parsed.compactSidebar).toBe(true);
    expect(parsed.compactSettings).toBe(false);
    expect(parsed.quickPrompts).toEqual([
      { id: "ok", title: "自定义", tag: "常用", content: "内容" },
    ]);
  });

  it("supports adding, updating, deleting, resetting, and restoring quick prompts", () => {
    expect(addQuickPrompt({ title: "   ", content: "内容" })).toBeNull();
    expect(addQuickPrompt({ title: "标题", content: "   " })).toBeNull();

    const created = addQuickPrompt({
      title: "  代码评审  ",
      tag: " 评审 ",
      content: "  检查边界条件和类型安全。  ",
    });
    expect(created).not.toBeNull();
    expect(created!.title).toBe("代码评审");
    expect(created!.tag).toBe("评审");
    expect(getPersonalPreferencesSnapshot().quickPrompts[0]).toEqual(created);

    const updated = updateQuickPrompt(created!.id, {
      title: "深度代码评审",
      content: "重点看状态一致性和性能。",
    });
    expect(updated?.title).toBe("深度代码评审");
    expect(updated?.content).toBe("重点看状态一致性和性能。");
    expect(updateQuickPrompt(created!.id, { title: "  " })).toBeNull();

    const beforeDelete = getPersonalPreferencesSnapshot().quickPrompts.map((item) => ({ ...item }));
    const undoDelete = deleteQuickPrompt(created!.id);
    expect(undoDelete).not.toBeNull();
    expect(deleteQuickPrompt("missing-id")).toBeNull();

    expect(undoDelete?.()).toBe(true);
    expect(getPersonalPreferencesSnapshot().quickPrompts).toEqual(beforeDelete);

    for (const item of getPersonalPreferencesSnapshot().quickPrompts) {
      deleteQuickPrompt(item.id);
    }
    __resetPersonalPreferencesCacheForTests();
    expect(getPersonalPreferencesSnapshot().quickPrompts).toEqual([]);

    const undoReset = resetQuickPrompts();
    expect(getPersonalPreferencesSnapshot().quickPrompts).toEqual(DEFAULT_QUICK_PROMPTS);

    expect(undoReset()).toBe(true);
    expect(getPersonalPreferencesSnapshot().quickPrompts).toEqual([]);
  });

  it("undoes a deletion at its original index without rewinding later changes", () => {
    const beforeDelete = getPersonalPreferencesSnapshot().quickPrompts;
    const removed = beforeDelete[1]!;
    const laterDeleted = beforeDelete[2]!;
    const laterEdited = beforeDelete[3]!;
    const undoDelete = deleteQuickPrompt(removed.id);
    const added = addQuickPrompt({ title: "新提示词", content: "新内容" });
    const edited = updateQuickPrompt(laterEdited.id, { content: "改过的内容" });
    deleteQuickPrompt(laterDeleted.id);

    expect(undoDelete?.()).toBe(true);
    expect(getPersonalPreferencesSnapshot().quickPrompts).toEqual([
      added,
      removed,
      beforeDelete[0],
      edited,
    ]);
    expect(undoDelete?.()).toBe(false);
  });

  it("keeps edits made after a reset when its old undo is invoked", () => {
    const undoReset = resetQuickPrompts();
    const added = addQuickPrompt({ title: "新提示词", content: "新内容" });
    expect(undoReset()).toBe(false);
    expect(getPersonalPreferencesSnapshot().quickPrompts[0]).toEqual(added);
  });

  it("notifies subscribers on change and respects unsubscribe", () => {
    const listener = vi.fn();
    const unsubscribe = subscribePersonalPreferences(listener);

    setActiveOnlyFilter(true);
    expect(listener).toHaveBeenCalledTimes(1);

    setActiveOnlyFilter(true);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    setCompactSidebar(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("appends prompt text cleanly without redundant spacing", () => {
    expect(appendPromptText("", "新模板")).toBe("新模板");
    expect(appendPromptText("   \n ", "新模板")).toBe("新模板");
    expect(appendPromptText("已有内容   \n", "新模板")).toBe("已有内容\n\n新模板");
  });

  it("resolves bilingual custom UI copy for zh-CN and en", () => {
    expect(customText("Quick prompts", undefined, "zh-CN")).toBe("常用提示词");
    expect(customText("Quick prompts", undefined, "en")).toBe("Quick prompts");
    expect(customText("Running {count}", { count: 3 }, "zh-CN")).toBe("运行中 3");
    expect(customText("Confirm reset?", undefined, "zh-CN")).toBe("确认恢复？");
    expect(customText("Undo", undefined, "zh-CN")).toBe("撤销");
  });
});
