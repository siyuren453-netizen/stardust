import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { customText, DEFAULT_QUICK_PROMPTS } from "./i18n/customText";

const expectedDefaults = {
  compactSidebar: true,
  compactSettings: true,
  showSidebarQuickBar: true,
  activeOnlyFilter: false,
  quickPrompts: DEFAULT_QUICK_PROMPTS,
};

async function reloadPreferences() {
  vi.resetModules();
  return import("./personalPreferences");
}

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
  let preferences: Awaited<ReturnType<typeof reloadPreferences>>;

  beforeEach(async () => {
    vi.stubGlobal("localStorage", createMemoryStorage());
    preferences = await reloadPreferences();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns expected defaults when storage is empty", () => {
    const snapshot = preferences.getPersonalPreferencesSnapshot();
    expect(snapshot).toEqual(expectedDefaults);
    expect(snapshot.quickPrompts.map((item) => item.title)).toEqual([
      "排查 Bug 找根因",
      "改论文降 AI 味",
      "数据分析与画图",
      "改动自查与收尾",
    ]);
  });

  it("persists preference toggles and reloads them cleanly", async () => {
    preferences.setCompactSidebar(false);
    preferences.setCompactSettings(false);
    preferences.setShowSidebarQuickBar(false);
    preferences.setActiveOnlyFilter(true);

    preferences = await reloadPreferences();
    const reloaded = preferences.getPersonalPreferencesSnapshot();
    expect(reloaded.compactSidebar).toBe(false);
    expect(reloaded.compactSettings).toBe(false);
    expect(reloaded.showSidebarQuickBar).toBe(false);
    expect(reloaded.activeOnlyFilter).toBe(true);
  });

  it("keeps updated in-memory state when localStorage.setItem throws", () => {
    const baseStorage = createMemoryStorage();
    baseStorage.setItem(
      preferences.PERSONAL_PREFERENCES_STORAGE_KEY,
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

    const initial = preferences.getPersonalPreferencesSnapshot();
    expect(initial.compactSidebar).toBe(true);
    expect(getItemSpy).toHaveBeenCalledTimes(1);

    preferences.setCompactSidebar(false);
    preferences.setActiveOnlyFilter(true);
    const created = preferences.addQuickPrompt({
      title: "仅内存保留",
      tag: "测试",
      content: "写入失败时仍需在内存中生效",
    });
    expect(created).not.toBeNull();

    // Repeated reads stay served from the authoritative in-memory cache without reverting to stale storage.
    const next = preferences.getPersonalPreferencesSnapshot();
    expect(next.compactSidebar).toBe(false);
    expect(next.activeOnlyFilter).toBe(true);
    expect(next.quickPrompts[0]).toEqual(created);
    expect(preferences.getPersonalPreferencesSnapshot()).toBe(next);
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

    const subscriber = vi.fn();
    const unsubscribe = preferences.subscribePersonalPreferences(subscriber);
    expect(preferences.getPersonalPreferencesSnapshot().compactSidebar).toBe(true);

    const nextPayload = JSON.stringify({
      ...expectedDefaults,
      compactSidebar: false,
      activeOnlyFilter: true,
    });
    for (const handler of listeners.get("storage") ?? []) {
      handler({
        key: preferences.PERSONAL_PREFERENCES_STORAGE_KEY,
        newValue: nextPayload,
      } as StorageEvent);
    }

    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(preferences.getPersonalPreferencesSnapshot().compactSidebar).toBe(false);
    expect(preferences.getPersonalPreferencesSnapshot().activeOnlyFilter).toBe(true);

    // Removing the key in another tab restores defaults.
    for (const handler of listeners.get("storage") ?? []) {
      handler({
        key: preferences.PERSONAL_PREFERENCES_STORAGE_KEY,
        newValue: null,
      } as StorageEvent);
    }

    expect(subscriber).toHaveBeenCalledTimes(2);
    expect(preferences.getPersonalPreferencesSnapshot()).toEqual(expectedDefaults);
    unsubscribe();
  });

  it("falls back safely when storage holds corrupted JSON or bad fields", async () => {
    localStorage.setItem(preferences.PERSONAL_PREFERENCES_STORAGE_KEY, "{broken json");
    preferences = await reloadPreferences();
    expect(preferences.getPersonalPreferencesSnapshot()).toEqual(expectedDefaults);

    localStorage.setItem(
      preferences.PERSONAL_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        compactSidebar: "invalid",
        compactSettings: false,
        quickPrompts: [{ id: "ok", title: "  自定义  ", tag: " 常用 ", content: "  内容  " }, {}],
      }),
    );
    preferences = await reloadPreferences();
    const parsed = preferences.getPersonalPreferencesSnapshot();
    expect(parsed.compactSidebar).toBe(true);
    expect(parsed.compactSettings).toBe(false);
    expect(parsed.quickPrompts).toEqual([
      { id: "ok", title: "自定义", tag: "常用", content: "内容" },
    ]);
  });

  it("supports adding, updating, deleting, resetting, and restoring quick prompts", async () => {
    expect(preferences.addQuickPrompt({ title: "   ", content: "内容" })).toBeNull();
    expect(preferences.addQuickPrompt({ title: "标题", content: "   " })).toBeNull();

    const created = preferences.addQuickPrompt({
      title: "  代码评审  ",
      tag: " 评审 ",
      content: "  检查边界条件和类型安全。  ",
    });
    expect(created).not.toBeNull();
    expect(created!.title).toBe("代码评审");
    expect(created!.tag).toBe("评审");
    expect(preferences.getPersonalPreferencesSnapshot().quickPrompts[0]).toEqual(created);

    const updated = preferences.updateQuickPrompt(created!.id, {
      title: "深度代码评审",
      content: "重点看状态一致性和性能。",
    });
    expect(updated?.title).toBe("深度代码评审");
    expect(updated?.content).toBe("重点看状态一致性和性能。");
    expect(preferences.updateQuickPrompt(created!.id, { title: "  " })).toBeNull();

    const beforeDelete = preferences
      .getPersonalPreferencesSnapshot()
      .quickPrompts.map((item) => ({ ...item }));
    const undoDelete = preferences.deleteQuickPrompt(created!.id);
    expect(undoDelete).not.toBeNull();
    expect(preferences.deleteQuickPrompt("missing-id")).toBeNull();

    expect(undoDelete?.()).toBe(true);
    expect(preferences.getPersonalPreferencesSnapshot().quickPrompts).toEqual(beforeDelete);

    for (const item of preferences.getPersonalPreferencesSnapshot().quickPrompts) {
      preferences.deleteQuickPrompt(item.id);
    }
    preferences = await reloadPreferences();
    expect(preferences.getPersonalPreferencesSnapshot().quickPrompts).toEqual([]);

    const undoReset = preferences.resetQuickPrompts();
    expect(preferences.getPersonalPreferencesSnapshot().quickPrompts).toEqual(
      DEFAULT_QUICK_PROMPTS,
    );

    expect(undoReset()).toBe(true);
    expect(preferences.getPersonalPreferencesSnapshot().quickPrompts).toEqual([]);
  });

  it("undoes a deletion at its original index without rewinding later changes", () => {
    const beforeDelete = preferences.getPersonalPreferencesSnapshot().quickPrompts;
    const removed = beforeDelete[1]!;
    const laterDeleted = beforeDelete[2]!;
    const laterEdited = beforeDelete[3]!;
    const undoDelete = preferences.deleteQuickPrompt(removed.id);
    const added = preferences.addQuickPrompt({ title: "新提示词", content: "新内容" });
    const edited = preferences.updateQuickPrompt(laterEdited.id, { content: "改过的内容" });
    preferences.deleteQuickPrompt(laterDeleted.id);

    expect(undoDelete?.()).toBe(true);
    expect(preferences.getPersonalPreferencesSnapshot().quickPrompts).toEqual([
      added,
      removed,
      beforeDelete[0],
      edited,
    ]);
    expect(undoDelete?.()).toBe(false);
  });

  it("keeps edits made after a reset when its old undo is invoked", () => {
    const undoReset = preferences.resetQuickPrompts();
    const added = preferences.addQuickPrompt({ title: "新提示词", content: "新内容" });
    expect(undoReset()).toBe(false);
    expect(preferences.getPersonalPreferencesSnapshot().quickPrompts[0]).toEqual(added);
  });

  it("notifies subscribers on change and respects unsubscribe", () => {
    const listener = vi.fn();
    const unsubscribe = preferences.subscribePersonalPreferences(listener);

    preferences.setActiveOnlyFilter(true);
    expect(listener).toHaveBeenCalledTimes(1);

    preferences.setActiveOnlyFilter(true);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    preferences.setCompactSidebar(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("appends prompt text cleanly without redundant spacing", () => {
    expect(preferences.appendPromptText("", "新模板")).toBe("新模板");
    expect(preferences.appendPromptText("   \n ", "新模板")).toBe("新模板");
    expect(preferences.appendPromptText("已有内容   \n", "新模板")).toBe("已有内容\n\n新模板");
  });

  it("resolves bilingual custom UI copy for zh-CN and en", () => {
    expect(customText("Quick prompts", undefined, "zh-CN")).toBe("常用提示词");
    expect(customText("Quick prompts", undefined, "en")).toBe("Quick prompts");
    expect(customText("Running {count}", { count: 3 }, "zh-CN")).toBe("运行中 3");
    expect(customText("Confirm reset?", undefined, "zh-CN")).toBe("确认恢复？");
    expect(customText("Undo", undefined, "zh-CN")).toBe("撤销");
  });

  it("hydrates quickPrompts from /api/custom/personal-sync and pushes mutations while tolerating errors silently", async () => {
    const requests: Array<{
      readonly method: string;
      readonly url: string;
      readonly body?: unknown;
    }> = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      requests.push({
        method,
        url,
        ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}),
      });
      if (method === "GET") {
        return new Response(
          JSON.stringify({
            ok: true,
            version: 4,
            updatedAt: "2026-11-30T00:00:00.000Z",
            quickPrompts: [
              { id: "synced-1", title: "云端提示词", tag: "同步", content: "来自服务端的提示词" },
            ],
            assistantReadWatermarks: {},
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          version: 5,
          updatedAt: "2026-11-30T00:01:00.000Z",
          assistantReadWatermarks: {},
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const synced = await preferences.syncPersonalPreferencesFromServer({ fetchImpl: mockFetch });
    expect(synced).toBe(true);
    expect(preferences.getPersonalPreferencesSnapshot().quickPrompts).toEqual([
      { id: "synced-1", title: "云端提示词", tag: "同步", content: "来自服务端的提示词" },
    ]);
    // Hydrating from server must not echo back a redundant PUT.
    expect(requests).toEqual([{ method: "GET", url: "/api/custom/personal-sync" }]);

    // Browser runtime mutations push quickPrompts via PUT, whereas layout toggles stay device-local.
    vi.stubGlobal("window", {
      location: { href: "http://127.0.0.1:3773/" },
      addEventListener() {},
      removeEventListener() {},
    });
    vi.stubGlobal("fetch", mockFetch);

    preferences.setCompactSidebar(false);
    await Promise.resolve();
    expect(requests).toHaveLength(1);

    const added = preferences.addQuickPrompt({
      title: "本地新增",
      tag: "效率",
      content: "测试推送到个人同步",
    });
    expect(added).not.toBeNull();
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
    expect(requests).toHaveLength(2);
    expect(requests[1]?.method).toBe("PUT");
    expect(requests[1]?.url).toBe("/api/custom/personal-sync");
    expect(requests[1]?.body).toEqual({
      expectedVersion: 4,
      quickPrompts: [
        added,
        { id: "synced-1", title: "云端提示词", tag: "同步", content: "来自服务端的提示词" },
      ],
    });

    // Server failures degrade silently without throwing or breaking local state.
    const failingFetch = vi.fn<typeof fetch>(async () => {
      throw new Error("offline");
    });
    expect(await preferences.syncPersonalPreferencesFromServer({ fetchImpl: failingFetch })).toBe(
      false,
    );
  });

  it("keeps unsent prompts across reload and rebases after a version conflict", async () => {
    const local = preferences.addQuickPrompt({ title: "Local", content: "mine" })!;
    preferences = await reloadPreferences();
    const remote = { id: "remote", tag: "", title: "Other device", content: "theirs" };
    const latest = { ...remote, content: "edited" };
    const base = {
      ok: true,
      version: 2,
      updatedAt: "2026-12-01T00:00:00.000Z",
      assistantReadWatermarks: {},
      quickPrompts: [remote],
    };
    const requests: unknown[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      if (init?.method === "GET") return Response.json(base);
      const patch = JSON.parse(String(init?.body));
      requests.push(patch);
      if (requests.length === 1)
        return Response.json(
          {
            errorCode: "version_conflict",
            snapshot: { ...base, version: 3, quickPrompts: [latest] },
          },
          { status: 409 },
        );
      return Response.json({ ...base, version: 4, quickPrompts: patch.quickPrompts });
    });
    expect(await preferences.syncPersonalPreferencesFromServer({ fetchImpl })).toBe(true);
    expect(requests).toEqual([
      { expectedVersion: 2, quickPrompts: [local, remote] },
      { expectedVersion: 3, quickPrompts: [local, latest] },
    ]);
    preferences = await reloadPreferences();
    expect(preferences.getPersonalPreferencesSnapshot().quickPrompts).toEqual([local, latest]);
  });

  it("seeds server when remote quickPrompts is absent and local quickPrompts was customized", async () => {
    preferences.addQuickPrompt({
      title: "本地定制",
      tag: "本地",
      content: "首次同步应上传到服务端",
    });
    const requests: Array<{ readonly method: string; readonly body?: unknown }> = [];
    const mockFetch = vi.fn<typeof fetch>(async (_input, init) => {
      const method = init?.method ?? "GET";
      requests.push({
        method,
        ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}),
      });
      return new Response(
        JSON.stringify({
          ok: true,
          version: 1,
          updatedAt: "2026-11-30T00:00:00.000Z",
          assistantReadWatermarks: {},
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    expect(await preferences.syncPersonalPreferencesFromServer({ fetchImpl: mockFetch })).toBe(
      true,
    );
    expect(requests.map((entry) => entry.method)).toEqual(["GET", "PUT"]);
    expect(
      (requests[1]?.body as { readonly quickPrompts?: Array<{ readonly title: string }> })
        ?.quickPrompts?.[0]?.title,
    ).toBe("本地定制");
  });
});
