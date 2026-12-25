import { describe, expect, it } from "vite-plus/test";
import { getGlimmerDepthTokens } from "./glimmerDepthSurface";
import {
  getMobileThemeVariables,
  themeColorContrastRatio,
  type MobileThemeVariables,
} from "./mobileTheme";

const paperVariables = {
  "--color-screen": "#fbf9f4",
  "--color-drawer": "#f8f5ee",
  "--color-card": "#ece5d8",
  "--color-grouped-card": "#e6ded0",
  "--color-subtle": "#ddd5c8",
  "--color-border": "#c9bdad",
  "--color-thread-selected": "#d8e1ee",
  "--color-foreground": "#26231f",
  "--color-foreground-secondary": "#554d43",
  "--color-foreground-muted": "#71685d",
  "--color-foreground-tertiary": "#877d70",
  "--color-primary": "#2f4d8a",
  "--color-primary-text": "#254276",
  "--color-inline-skill-background": "#dfe7f4",
  "--color-inline-skill-foreground": "#254276",
  "--color-danger-foreground": "#a6372c",
  "--color-warning-foreground": "#855617",
  "--color-warning": "#f1dfbf",
  "--color-danger": "#f4d2ce",
  "--color-primary-foreground": "#ffffff",
  "--color-switch-inactive-track": "#c9bdad",
  "--color-glass-fallback": "#ece5d8",
  "--color-user-bubble": "#dfe7f4",
  "--color-backdrop": "rgba(30, 25, 20, 0.22)",
  "--color-separator": "#d6cbbb",
  "--color-input-border": "#b9aa97",
  "--color-primary-shadow": "#17233d",
} as unknown as MobileThemeVariables;

describe("getGlimmerDepthTokens", () => {
  it("uses the active theme variables for non-rainy surfaces", () => {
    const tokens = getGlimmerDepthTokens("light", paperVariables);

    expect(tokens.bg).toBe("#fbf9f4");
    expect(tokens.sheet).toBe("#ece5d8");
    expect(tokens.accent).toBe("#2f4d8a");
    expect(tokens.t1).toBe("#26231f");
    expect(tokens.selectedBg).toBe("#d8e1ee");
  });

  it.each(["light", "dark"] as const)(
    "keeps readable accent foreground on Glimmer blue and adjusts on pale yellow in %s",
    (mode) => {
      const vars = getMobileThemeVariables("rainy-window", mode);
      const tokens = getGlimmerDepthTokens(mode, vars);
      expect(tokens.accent.toUpperCase()).toBe(mode === "light" ? "#2563EB" : "#60A5FA");
      expect(tokens.accentFg.toUpperCase()).toBe(mode === "light" ? "#FFFFFF" : "#090B10");
      const yellow = getGlimmerDepthTokens(mode, { ...vars, "--color-primary": "#FFEF88" });
      expect(themeColorContrastRatio(yellow.accent, yellow.accentFg)).toBeGreaterThanOrEqual(3);
    },
  );

  it("keeps the built-in Warm Alabaster & Obsidian-Graphite palette when no variables are supplied", () => {
    const dark = getGlimmerDepthTokens("dark");
    const light = getGlimmerDepthTokens("light");
    expect(dark.bg).toBe("#0C0C0E");
    expect(dark.silkCardBg).toBe("#141417");
    expect(dark.accent).toBe("#60A5FA");
    expect(dark.accentFg).toBe("#090B10");
    expect(dark.obsidianSurfaceStart).toBe("#1A1B20");
    expect(dark.obsidianActionPrimaryBg).toBe("#F4F4F6");

    expect(light.bg).toBe("#F7F7F5");
    expect(light.silkCardBg).toBe("#FFFFFF");
    expect(light.accent).toBe("#2563EB");
    expect(light.accentFg).toBe("#FFFFFF");
    expect(light.obsidianSurfaceStart).toBe("#FFFFFF");
    expect(light.obsidianSurfaceEnd).toBe("#FBFBF9");
    expect(light.obsidianText).toBe("#141413");
    expect(light.obsidianActionPrimaryBg).toBe("#18181B");
    expect(light.obsidianActionPrimaryFg).toBe("#FFFFFF");
  });
});
