import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createComposerDraftMediaStore,
  createComposerDraftPersistence,
} from "./composerDraftPersistence";

afterEach(() => vi.useRealTimers());
function setup() {
  const saved = new Map<string, string>();
  let unavailable = false;
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (unavailable) throw new DOMException("Full", "QuotaExceededError");
      saved.set(key, value);
    },
    removeItem: (key: string) => {
      saved.delete(key);
    },
  };
  const controller = createComposerDraftPersistence({
    storage: () => storage,
    serialize: JSON.stringify,
  });
  return {
    saved,
    controller,
    fail: (value: boolean) => {
      unavailable = value;
    },
  };
}
describe("recoverable composer persistence", () => {
  it("flushes the final keystroke before the debounce and restores it", () => {
    vi.useFakeTimers();
    const { controller, saved } = setup();
    controller.setItem("draft", { state: { prompt: "最后一个字" }, version: 9 });
    expect(saved.has("draft")).toBe(false);
    controller.flush();
    expect(JSON.parse(controller.getItem("draft")!).state.prompt).toBe("最后一个字");
    expect(controller.getStatus()).toBe("saved");
    vi.runAllTimers();
    expect(saved.size).toBe(1);
  });
  it("retains failed writes, preserves the last good record and retries the newest input", () => {
    vi.useFakeTimers();
    const { controller, saved, fail } = setup();
    controller.setItem("draft", { state: { prompt: "original" } });
    controller.flush();
    fail(true);
    controller.setItem("draft", { state: { prompt: "unsaved" } });
    vi.advanceTimersByTime(300);
    expect(controller.getStatus()).toBe("unavailable");
    expect(JSON.parse(saved.get("draft")!).state.prompt).toBe("original");
    expect(JSON.parse(controller.recovery().pendingRecord!).state.prompt).toBe("unsaved");
    controller.setItem("draft", { state: { prompt: "newest" } });
    fail(false);
    controller.retry();
    expect(controller.getStatus()).toBe("saved");
    expect(JSON.parse(saved.get("draft")!).state.prompt).toBe("newest");
  });
  it("does not overwrite or delete a corrupt record and exports both records", () => {
    const { controller, saved } = setup();
    saved.set("draft", "{broken");
    expect(controller.getItem("draft")).toBe(null);
    controller.setItem("draft", { state: { prompt: "new input" } });
    controller.flush();
    controller.removeItem("draft");
    expect(saved.get("draft")).toBe("{broken");
    expect(controller.getStatus()).toBe("corrupt");
    expect(controller.recovery().savedRecord).toBe("{broken");
    expect(JSON.parse(controller.recovery().pendingRecord!).state.prompt).toBe("new input");
  });
  it("re-probes blocked reads without overwriting recovered or malformed records", () => {
    for (const existing of [null, '{"state":{"prompt":"older"}}', "{bad"]) {
      let denied = true;
      const storage = { getItem: () => existing, setItem: vi.fn(), removeItem: vi.fn() };
      const controller = createComposerDraftPersistence({
        storage: () => {
          if (denied) throw new Error("Unavailable");
          return storage;
        },
        serialize: JSON.stringify,
      });
      expect(controller.getItem("draft")).toBeNull();
      controller.setItem("draft", { state: { prompt: "new" } });
      controller.retry();
      expect(storage.setItem).not.toHaveBeenCalled();
      denied = false;
      controller.retry();
      expect(storage.setItem).toHaveBeenCalledTimes(existing === null ? 1 : 0);
      expect(controller.recovery().savedRecord).toBe(existing);
      if (existing === null) expect(controller.getStatus()).toBe("saved");
    }
  });

  it("keeps a media read failure visible after an ordinary text save", () => {
    const { controller } = setup();
    controller.setMediaUnavailable(true);
    controller.setItem("draft", { state: { prompt: "saved" } });
    controller.flush();
    expect(controller.getStatus()).toBe("unavailable");
    controller.setMediaUnavailable(false);
    expect(controller.getStatus()).toBe("saved");
  });

  it("survives denied access to the storage property", () => {
    const controller = createComposerDraftPersistence({
      storage: () => {
        throw new DOMException("Denied", "SecurityError");
      },
      serialize: JSON.stringify,
    });
    expect(controller.getItem("draft")).toBe(null);
    controller.setItem("draft", { state: { prompt: "keep me" } });
    expect(() => controller.flush()).not.toThrow();
    expect(controller.getStatus()).toBe("unavailable");
    expect(JSON.parse(controller.recovery().pendingRecord!).state.prompt).toBe("keep me");
  });

  it("falls back to compact serialization on quota errors instead of staying unavailable", () => {
    const saved = new Map<string, string>();
    const storage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (value.length > 200) throw new DOMException("Full", "QuotaExceededError");
        saved.set(key, value);
      },
      removeItem: (key: string) => {
        saved.delete(key);
      },
    };
    const controller = createComposerDraftPersistence<{ prompt: string; dataUrl: string }>({
      storage: () => storage,
      serialize: (value) => JSON.stringify({ state: value }),
      serializeFallback: (value) => JSON.stringify({ state: { prompt: value.prompt } }),
    });
    controller.setItem("draft", { prompt: "keep my text", dataUrl: "x".repeat(500) });
    controller.flush();
    expect(controller.getStatus()).toBe("saved");
    expect(JSON.parse(saved.get("draft")!).state).toEqual({ prompt: "keep my text" });
  });

  it("stays unavailable when even the quota fallback exceeds storage", () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };
    const controller = createComposerDraftPersistence<{ prompt: string; dataUrl: string }>({
      storage: () => storage,
      serialize: (value) => JSON.stringify({ state: value }),
      serializeFallback: (value) => JSON.stringify({ state: { prompt: value.prompt } }),
    });
    controller.setItem("draft", { prompt: "keep my text", dataUrl: "x".repeat(500) });
    controller.flush();
    expect(controller.getStatus()).toBe("unavailable");
  });

  it("degrades safely when IndexedDB is absent or throws on access", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
    try {
      Object.defineProperty(globalThis, "indexedDB", {
        configurable: true,
        get() {
          throw new DOMException("Blocked", "SecurityError");
        },
      });
      const media = createComposerDraftMediaStore("test-blocked-db");
      expect(media.isAvailable()).toBe(false);
      expect(await media.put("k1", "data:image/png;base64,AA==")).toBe(false);
      expect(await media.get("k1")).toBeNull();
      expect((await media.getMany(["k1"])).size).toBe(0);
      await expect(media.delete("k1")).resolves.toBeUndefined();
    } finally {
      if (original) Object.defineProperty(globalThis, "indexedDB", original);
      else delete (globalThis as Record<string, unknown>).indexedDB;
    }
  });
});
