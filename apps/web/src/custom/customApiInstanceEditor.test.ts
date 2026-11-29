import { describe, expect, it } from "vite-plus/test";

import {
  addManualModelToList,
  clearScannedModelsFromList,
  filterScannedModelsList,
  normalizeCustomApiBaseUrlDraft,
  removeModelFromList,
  selectScannedModelsInList,
  serializeCustomModelSettings,
  toggleScannedModelInList,
  type ScannedModelOption,
} from "./CustomApiInstanceEditor";

describe("CustomApiInstanceEditor helpers", () => {
  it("normalizes common Chinese relay and protocol Base URLs without breaking valid custom paths", () => {
    expect(
      normalizeCustomApiBaseUrlDraft(
        "openai-compatible",
        "  https://relay.example.com/v1/v1/chat/completions/  ",
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://relay.example.com/v1",
      wasNormalized: true,
      isEmpty: false,
    });

    expect(
      normalizeCustomApiBaseUrlDraft(
        "openai-compatible",
        "https://dashscope.aliyuncs.com/compatible-mode/v1/",
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      wasNormalized: true,
      isEmpty: false,
    });

    expect(
      normalizeCustomApiBaseUrlDraft(
        "openai-compatible",
        "https://generativelanguage.googleapis.com/v1beta/openai",
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      wasNormalized: false,
      isEmpty: false,
    });

    expect(
      normalizeCustomApiBaseUrlDraft(
        "anthropic-compatible",
        "https://relay.example.com/claude/v1/messages",
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://relay.example.com/claude/v1",
      wasNormalized: true,
      isEmpty: false,
    });

    expect(normalizeCustomApiBaseUrlDraft("ollama", "")).toEqual({
      ok: true,
      normalizedUrl: "http://127.0.0.1:11434",
      wasNormalized: false,
      isEmpty: true,
    });

    expect(normalizeCustomApiBaseUrlDraft("ollama", "http://127.0.0.1:11434/api/chat")).toEqual({
      ok: true,
      normalizedUrl: "http://127.0.0.1:11434",
      wasNormalized: true,
      isEmpty: false,
    });

    expect(
      normalizeCustomApiBaseUrlDraft("openai-compatible", "https://user:pass@relay.example.com/v1"),
    ).toMatchObject({
      ok: false,
      errorKey: "Base URL must not include embedded credentials.",
    });

    expect(
      normalizeCustomApiBaseUrlDraft("openai-compatible", "https://relay.example.com/v1?key=1"),
    ).toMatchObject({
      ok: false,
      errorKey: "Base URL must not include query parameters or fragments.",
    });
  });

  it("toggles, batch-selects, clears, adds, removes, and filters scanned + manual models cleanly", () => {
    const scanned: ReadonlyArray<ScannedModelOption> = [
      { slug: "deepseek-reasoner", name: "DeepSeek Reasoner", ownedBy: "deepseek" },
      { slug: "deepseek-chat", name: "deepseek-chat", ownedBy: "deepseek" },
      { slug: "claude-3-7-sonnet", name: "Claude 3.7 Sonnet", ownedBy: "anthropic" },
    ];

    let models = toggleScannedModelInList([], scanned[0]!);
    expect(models).toEqual([{ slug: "deepseek-reasoner", name: "DeepSeek Reasoner" }]);

    // Toggling the same model removes it.
    models = toggleScannedModelInList(models, scanned[0]!);
    expect(models).toEqual([]);

    // Batch selecting only a filtered slice preserves any manual models without duplicating.
    models = addManualModelToList(models, "my-private-model", "My Private");
    const deepseekOnly = filterScannedModelsList(scanned, "deepseek", false, new Set());
    expect(deepseekOnly.map((m) => m.slug)).toEqual(["deepseek-reasoner", "deepseek-chat"]);

    models = selectScannedModelsInList(models, deepseekOnly);
    expect(models).toEqual([
      { slug: "my-private-model", name: "My Private" },
      { slug: "deepseek-reasoner", name: "DeepSeek Reasoner" },
      "deepseek-chat",
    ]);

    // Selected-only filter shows only configured models from scanned catalog.
    const selectedSlugs = new Set(["my-private-model", "deepseek-reasoner", "deepseek-chat"]);
    expect(filterScannedModelsList(scanned, "", true, selectedSlugs).map((m) => m.slug)).toEqual([
      "deepseek-reasoner",
      "deepseek-chat",
    ]);

    // Clearing scanned subset preserves manual models.
    models = clearScannedModelsFromList(models, deepseekOnly);
    expect(models).toEqual([{ slug: "my-private-model", name: "My Private" }]);

    // Updating manual model replaces same slug with updated display name.
    models = addManualModelToList(models, "my-private-model", "my-private-model");
    expect(models).toEqual(["my-private-model"]);

    models = removeModelFromList(models, "my-private-model");
    expect(models).toEqual([]);

    expect(
      serializeCustomModelSettings([
        { slug: "a", name: "a" },
        { slug: "b", name: "Model B" },
      ]),
    ).toEqual(["a", { slug: "b", name: "Model B" }]);
  });
});
