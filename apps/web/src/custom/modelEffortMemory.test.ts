import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ProviderOptionDescriptor } from "@t3tools/contracts";

import {
  MODEL_EFFORT_MEMORY_STORAGE_KEY,
  __resetModelEffortMemoryCacheForTests,
  clearRememberedModelEffort,
  getRememberedModelEffort,
  makeModelEffortMemoryKey,
  mergeRememberedEffortIntoOptions,
  publishCascadingEffortPick,
  rememberModelEffort,
  resolveRememberedReasoningChoice,
  subscribeCascadingEffortPick,
} from "./modelEffortMemory";

const REASONING_DESCRIPTOR: ProviderOptionDescriptor = {
  id: "reasoningEffort",
  label: "Reasoning effort",
  type: "select",
  role: "reasoning",
  currentValue: "medium",
  options: [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium", isDefault: true },
    { id: "high", label: "High" },
  ],
};

function installMockLocalStorage(initial?: Record<string, string>) {
  const backing = new Map<string, string>(Object.entries(initial ?? {}));
  let throwOnSet = false;
  const mockStorage: Storage = {
    get length() {
      return backing.size;
    },
    clear() {
      backing.clear();
    },
    getItem(key) {
      return backing.get(key) ?? null;
    },
    key(index) {
      return [...backing.keys()][index] ?? null;
    },
    removeItem(key) {
      backing.delete(key);
    },
    setItem(key, value) {
      if (throwOnSet) {
        throw new Error("QuotaExceededError");
      }
      backing.set(key, value);
    },
  };
  Object.defineProperty(globalThis, "window", {
    value: {
      localStorage: mockStorage,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
    configurable: true,
    writable: true,
  });
  return {
    backing,
    setThrowOnSet(next: boolean) {
      throwOnSet = next;
    },
  };
}

describe("modelEffortMemory", () => {
  beforeEach(() => {
    __resetModelEffortMemoryCacheForTests();
  });

  afterEach(() => {
    __resetModelEffortMemoryCacheForTests();
  });

  it("persists and restores effort per instanceId:modelSlug under the fixed storage key", () => {
    const { backing } = installMockLocalStorage();

    rememberModelEffort("codex", "gpt-6-astra", { optionId: "reasoningEffort", value: "high" });
    rememberModelEffort("custom_api_1", "deepseek-reasoner", {
      optionId: "reasoningEffort",
      value: "low",
    });

    expect(makeModelEffortMemoryKey("codex", "gpt-6-astra")).toBe("codex:gpt-6-astra");
    expect(getRememberedModelEffort("codex", "gpt-6-astra")?.value).toBe("high");
    expect(getRememberedModelEffort("custom_api_1", "deepseek-reasoner")?.value).toBe("low");
    expect(backing.has(MODEL_EFFORT_MEMORY_STORAGE_KEY)).toBe(true);

    // Reset in-memory cache and confirm hydration from localStorage.
    __resetModelEffortMemoryCacheForTests();
    expect(getRememberedModelEffort("codex", "gpt-6-astra")?.value).toBe("high");
    expect(getRememberedModelEffort("custom_api_1", "deepseek-reasoner")?.value).toBe("low");

    clearRememberedModelEffort("codex", "gpt-6-astra");
    expect(getRememberedModelEffort("codex", "gpt-6-astra")).toBeNull();
  });

  it("keeps authoritative in-memory cache intact when localStorage writes fail", () => {
    const storage = installMockLocalStorage();
    storage.setThrowOnSet(true);

    expect(() =>
      rememberModelEffort("codex", "gpt-6-astra", { optionId: "reasoningEffort", value: "high" }),
    ).not.toThrow();

    expect(getRememberedModelEffort("codex", "gpt-6-astra")?.value).toBe("high");
    expect(storage.backing.has(MODEL_EFFORT_MEMORY_STORAGE_KEY)).toBe(false);
  });

  it("recovers safely from corrupted storage JSON", () => {
    installMockLocalStorage({
      [MODEL_EFFORT_MEMORY_STORAGE_KEY]: "{not-valid-json",
    });

    expect(getRememberedModelEffort("codex", "gpt-6-astra")).toBeNull();
    rememberModelEffort("codex", "gpt-6-astra", { optionId: "reasoningEffort", value: "low" });
    expect(getRememberedModelEffort("codex", "gpt-6-astra")?.value).toBe("low");
  });

  it("validates remembered values against current model descriptors and merges without dropping other options", () => {
    installMockLocalStorage();

    rememberModelEffort("codex", "gpt-6-astra", { optionId: "reasoningEffort", value: "high" });
    const entry = getRememberedModelEffort("codex", "gpt-6-astra");
    expect(resolveRememberedReasoningChoice(entry, REASONING_DESCRIPTOR)).toBe("high");

    const merged = mergeRememberedEffortIntoOptions(
      [{ id: "serviceTier", value: "fast" }],
      REASONING_DESCRIPTOR,
      entry,
    );
    expect(merged).toEqual([
      { id: "serviceTier", value: "fast" },
      { id: "reasoningEffort", value: "high" },
    ]);

    // Stale value not supported by descriptor is ignored safely.
    rememberModelEffort("codex", "gpt-6-astra", {
      optionId: "reasoningEffort",
      value: "removed-level",
    });
    const stale = getRememberedModelEffort("codex", "gpt-6-astra");
    expect(resolveRememberedReasoningChoice(stale, REASONING_DESCRIPTOR)).toBeNull();
  });

  it("notifies cascading effort pick subscribers and unsubscribes cleanly", () => {
    const received: Array<unknown> = [];
    const unsubscribe = subscribeCascadingEffortPick((event) => {
      received.push(event);
    });

    publishCascadingEffortPick({
      instanceId: "codex",
      model: "gpt-6-astra",
      optionId: "reasoningEffort",
      value: "high",
    });
    expect(received).toHaveLength(1);

    unsubscribe();
    publishCascadingEffortPick({
      instanceId: "codex",
      model: "gpt-6-astra",
      optionId: "reasoningEffort",
      value: "low",
    });
    expect(received).toHaveLength(1);
  });
});
