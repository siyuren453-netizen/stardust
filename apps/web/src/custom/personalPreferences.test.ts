import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";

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
import {
  classifyPersonalActiveThread,
  isPersonalActiveThread,
  summarizePersonalActiveThreads,
  type ActiveThreadStatusInput,
} from "./activeThreadStatus";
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

function makeThread(overrides: Partial<ActiveThreadStatusInput> = {}): ActiveThreadStatusInput {
  return {
    id: ThreadId.make("thread-1"),
    environmentId: EnvironmentId.make("env-local"),
    projectId: ProjectId.make("proj-1"),
    title: "测试会话",
    updatedAt: "2026-11-27T10:00:00.000Z",
    deletedAt: null,
    archivedAt: null,
    settledOverride: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    hasActionableProposedPlan: false,
    interactionMode: "default",
    blockedOnThreadWait: false,
    pendingBackgroundTasks: [],
    latestRun: null,
    runtime: null,
    ...overrides,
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

  it("supports adding, updating, deleting, and resetting quick prompts", () => {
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

    expect(deleteQuickPrompt(created!.id)).toBe(true);
    expect(deleteQuickPrompt("missing-id")).toBe(false);

    for (const item of getPersonalPreferencesSnapshot().quickPrompts) {
      deleteQuickPrompt(item.id);
    }
    __resetPersonalPreferencesCacheForTests();
    expect(getPersonalPreferencesSnapshot().quickPrompts).toEqual([]);

    const restored = resetQuickPrompts();
    expect(restored).toEqual(DEFAULT_QUICK_PROMPTS);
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
  });
});

describe("activeThreadStatus", () => {
  it("classifies attention, running, and real errors without flagging user cancellations", () => {
    const approvalThread = makeThread({
      id: ThreadId.make("t-approval"),
      hasPendingApprovals: true,
    });
    const runningThread = makeThread({
      id: ThreadId.make("t-running"),
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-1"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-11-27T10:01:00.000Z",
      },
    });
    const failedThread = makeThread({
      id: ThreadId.make("t-failed"),
      latestRun: {
        runId: RunId.make("r-2"),
        status: "failed",
        requestedAt: "2026-11-27T10:00:00.000Z",
        startedAt: "2026-11-27T10:00:01.000Z",
        completedAt: "2026-11-27T10:00:10.000Z",
        assistantMessageId: null,
      },
    });
    const cancelledThread = makeThread({
      id: ThreadId.make("t-cancelled"),
      latestRun: {
        runId: RunId.make("r-3"),
        status: "interrupted",
        requestedAt: "2026-11-27T10:00:00.000Z",
        startedAt: "2026-11-27T10:00:01.000Z",
        completedAt: "2026-11-27T10:00:05.000Z",
        assistantMessageId: null,
      },
      runtime: {
        status: "idle",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: "old error before cancel",
        updatedAt: "2026-11-27T10:00:05.000Z",
      },
    });
    const recoveredThread = makeThread({
      id: ThreadId.make("t-recovered"),
      latestRun: {
        runId: RunId.make("r-4"),
        status: "completed",
        requestedAt: "2026-11-27T10:00:00.000Z",
        startedAt: "2026-11-27T10:00:01.000Z",
        completedAt: "2026-11-27T10:00:08.000Z",
        assistantMessageId: null,
      },
      runtime: {
        status: "idle",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: "stale error from earlier turn",
        updatedAt: "2026-11-27T10:00:08.000Z",
      },
    });

    expect(classifyPersonalActiveThread(approvalThread)).toEqual({
      kind: "attention",
      labelKey: "Needs approval",
    });
    expect(classifyPersonalActiveThread(runningThread)).toEqual({
      kind: "running",
      labelKey: "Running",
    });
    expect(classifyPersonalActiveThread(failedThread)).toEqual({
      kind: "error",
      labelKey: "Run failed",
    });
    expect(isPersonalActiveThread(cancelledThread)).toBe(false);
    expect(isPersonalActiveThread(recoveredThread)).toBe(false);

    const summary = summarizePersonalActiveThreads([
      runningThread,
      cancelledThread,
      failedThread,
      approvalThread,
      recoveredThread,
    ]);
    expect(summary.totalCount).toBe(3);
    expect(summary.ordered.map((entry) => entry.thread.id)).toEqual([
      ThreadId.make("t-approval"),
      ThreadId.make("t-failed"),
      ThreadId.make("t-running"),
    ]);
  });
});
