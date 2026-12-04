import { describe, expect, it } from "vitest";

import { formatMobileModelDisplayName, normalizeModelDisplayName } from "./modelOptions";

describe("formatMobileModelDisplayName", () => {
  it("prefers normalized catalog model name or label over raw slug", () => {
    expect(formatMobileModelDisplayName("gpt-6.2-astra", { name: "GPT-6.2-Astra" })).toBe(
      "GPT-6.2 Astra",
    );
    expect(formatMobileModelDisplayName("claude-opus-4-6", { label: "Claude Opus 4.6" })).toBe(
      "Claude Opus 4.6",
    );
  });

  it("formats GPT slugs with version and suffixes into full readable names", () => {
    expect(formatMobileModelDisplayName("gpt-6.2-astra")).toBe("GPT-6.2 Astra");
    expect(formatMobileModelDisplayName("gpt-6.2-sol")).toBe("GPT-6.2 Sol");
    expect(formatMobileModelDisplayName("openai/gpt-5.4")).toBe("GPT-5.4");
    expect(formatMobileModelDisplayName("gpt-5.3-codex-spark")).toBe("GPT-5.3 Codex Spark");
  });

  it("humanizes uncatalogued Gemini and Claude slugs into full readable names", () => {
    expect(formatMobileModelDisplayName("gemini-4-neon")).toBe("Gemini 4 Neon");
    expect(formatMobileModelDisplayName("antigravity/gemini-4-neon")).toBe("Gemini 4 Neon");
    expect(formatMobileModelDisplayName("gemini-pro-orchestrator-neon")).toBe(
      "Gemini Pro Orchestrator Neon",
    );
    expect(formatMobileModelDisplayName("claude-opus-4-6")).toBe("Claude Opus 4.6");
    expect(formatMobileModelDisplayName("swe-2")).toBe("SWE 2");
  });

  it("returns null for empty input and keeps normalizeModelDisplayName compatible", () => {
    expect(formatMobileModelDisplayName(null)).toBeNull();
    expect(formatMobileModelDisplayName("   ")).toBeNull();
    expect(normalizeModelDisplayName("GPT-6.2-Astra")).toBe("GPT-6.2 Astra");
  });
});
