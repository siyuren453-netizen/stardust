import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_CHAT_SPACE_FOLDERS,
  DEFAULT_WORKSPACE_SPACES_STATE,
  WORKSPACE_SPACES_STORAGE_KEY,
  __resetWorkspaceSpacesForTests,
  assignThreadToChatFolder,
  createChatSpaceFolder,
  deleteChatSpaceFolder,
  getDefaultChatSpaceFolders,
  getWorkspaceSpacesSnapshot,
  groupThreadsForChatSpace,
  isChatSpaceActive,
  reloadWorkspaceSpacesFromStorage,
  renameChatSpaceFolder,
  resolveChatSpaceFolderDisplayName,
  setActiveWorkspaceSpace,
  setWorkspaceSpacesEnabled,
  toggleChatSpaceFolderCollapsed,
} from "./workspaceSpaces";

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

const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: createMemoryStorage(),
  });
  __resetWorkspaceSpacesForTests();
});

afterEach(() => {
  __resetWorkspaceSpacesForTests();
  if (originalLocalStorageDescriptor) {
    Object.defineProperty(globalThis, "localStorage", originalLocalStorageDescriptor);
  }
});

describe("workspaceSpaces", () => {
  it("defaults to disabled in code space with built-in chat folders", () => {
    const state = getWorkspaceSpacesSnapshot();
    expect(state).toEqual(DEFAULT_WORKSPACE_SPACES_STATE);
    expect(state.enabled).toBe(false);
    expect(state.activeSpace).toBe("code");
    expect(isChatSpaceActive(state)).toBe(false);
    expect(state.folders.map((folder) => folder.id)).toEqual(
      DEFAULT_CHAT_SPACE_FOLDERS.map((folder) => folder.id),
    );
  });

  it("ignores switching to chat space while disabled, and switches cleanly when enabled", () => {
    setActiveWorkspaceSpace("chat");
    expect(getWorkspaceSpacesSnapshot().activeSpace).toBe("code");
    expect(isChatSpaceActive(getWorkspaceSpacesSnapshot())).toBe(false);

    setWorkspaceSpacesEnabled(true);
    setActiveWorkspaceSpace("chat");
    expect(isChatSpaceActive(getWorkspaceSpacesSnapshot())).toBe(true);

    // Turning the feature back off immediately reverts to code space without deleting folders.
    setWorkspaceSpacesEnabled(false);
    expect(getWorkspaceSpacesSnapshot().activeSpace).toBe("code");
    expect(isChatSpaceActive(getWorkspaceSpacesSnapshot())).toBe(false);
    expect(getWorkspaceSpacesSnapshot().folders.length).toBe(DEFAULT_CHAT_SPACE_FOLDERS.length);
  });

  it("supports creating, renaming, collapsing, and deleting folders while preserving thread safety", () => {
    const created = createChatSpaceFolder("  论文润色  ");
    expect(created).not.toBeNull();
    expect(created?.name).toBe("论文润色");
    expect(createChatSpaceFolder("   ")).toBeNull();

    const renamed = renameChatSpaceFolder(created!.id, "开题与写作");
    expect(renamed?.name).toBe("开题与写作");
    expect(renameChatSpaceFolder(created!.id, "  ")).toBeNull();

    toggleChatSpaceFolderCollapsed(created!.id);
    expect(
      getWorkspaceSpacesSnapshot().folders.find((folder) => folder.id === created!.id)?.collapsed,
    ).toBe(true);

    assignThreadToChatFolder("local:thread-1", created!.id);
    expect(getWorkspaceSpacesSnapshot().threadFolderByKey["local:thread-1"]).toBe(created!.id);

    // Deleting a folder moves its threads back to uncategorized.
    expect(deleteChatSpaceFolder(created!.id)).toBe(true);
    expect(deleteChatSpaceFolder("non-existent")).toBe(false);
    expect(getWorkspaceSpacesSnapshot().threadFolderByKey["local:thread-1"]).toBeUndefined();
  });

  it("assigns, moves, unassigns, and groups threads cleanly", () => {
    const writingId = DEFAULT_CHAT_SPACE_FOLDERS[0]!.id;
    const studyId = DEFAULT_CHAT_SPACE_FOLDERS[1]!.id;

    assignThreadToChatFolder("local:t1", writingId);
    assignThreadToChatFolder("local:t2", studyId);
    assignThreadToChatFolder("local:t3", "missing-folder-id");
    expect(getWorkspaceSpacesSnapshot().threadFolderByKey["local:t3"]).toBeUndefined();

    const sampleThreads = [
      { key: "local:t1", title: "摘要润色" },
      { key: "local:t2", title: "统计方法" },
      { key: "local:t3", title: "随手提问" },
    ];
    const grouped = groupThreadsForChatSpace(
      sampleThreads,
      (item) => item.key,
      getWorkspaceSpacesSnapshot(),
    );
    expect(grouped.folders[0]?.threads.map((item) => item.key)).toEqual(["local:t1"]);
    expect(grouped.folders[1]?.threads.map((item) => item.key)).toEqual(["local:t2"]);
    expect(grouped.uncategorized.map((item) => item.key)).toEqual(["local:t3"]);

    assignThreadToChatFolder("local:t1", null);
    const afterUnassign = groupThreadsForChatSpace(
      sampleThreads,
      (item) => item.key,
      getWorkspaceSpacesSnapshot(),
    );
    expect(afterUnassign.folders[0]?.threads).toEqual([]);
    expect(afterUnassign.uncategorized.map((item) => item.key)).toEqual(["local:t1", "local:t3"]);
  });

  it("reloads state from storage and prunes invalid folder references", () => {
    localStorage.setItem(
      WORKSPACE_SPACES_STORAGE_KEY,
      JSON.stringify({
        enabled: true,
        activeSpace: "chat",
        folders: [{ id: "notes", name: "阅读笔记", collapsed: true }],
        threadFolderByKey: {
          "local:t1": "notes",
          "local:t2": "deleted-folder",
        },
      }),
    );

    const reloaded = reloadWorkspaceSpacesFromStorage();
    expect(reloaded.enabled).toBe(true);
    expect(reloaded.activeSpace).toBe("chat");
    expect(reloaded.folders).toEqual([{ id: "notes", name: "阅读笔记", collapsed: true }]);
    expect(reloaded.threadFolderByKey).toEqual({ "local:t1": "notes" });
  });

  it("localizes built-in default folder names cleanly between English and Chinese without touching custom names", () => {
    const enFolders = getDefaultChatSpaceFolders("en");
    expect(enFolders.map((folder) => folder.name)).toEqual([
      "Writing & Papers",
      "Study & Research",
      "Daily Q&A",
    ]);

    const zhDefaultSaved = { id: "writing-papers", name: "写作与论文" };
    expect(resolveChatSpaceFolderDisplayName(zhDefaultSaved, "en")).toBe("Writing & Papers");
    expect(resolveChatSpaceFolderDisplayName(zhDefaultSaved, "zh-CN")).toBe("写作与论文");

    const customRenamed = { id: "writing-papers", name: "My Custom Folder" };
    expect(resolveChatSpaceFolderDisplayName(customRenamed, "zh-CN")).toBe("My Custom Folder");
  });
});
