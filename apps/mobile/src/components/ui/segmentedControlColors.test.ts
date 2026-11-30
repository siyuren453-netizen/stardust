import { describe, expect, it } from "vite-plus/test";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { getMobileThemeVariables } from "../../lib/mobileTheme";
import { segmentedControlColors } from "./segmentedControlColors";

describe("segmentedControlColors", () => {
  it("returns borderless track and glimmer-depth thumb tokens for rainy-window in dark mode", () => {
    const vars = getMobileThemeVariables("rainy-window", "dark");
    const glimmer = getGlimmerDepthTokens("dark");
    const standalone = segmentedControlColors(vars, "dark", "standalone", "ios", "rainy-window");
    const card = segmentedControlColors(vars, "dark", "card", "ios", "rainy-window");

    expect(standalone.trackColor).toBe("rgba(8, 11, 24, 0.48)");
    expect(card.trackColor).toBe("rgba(6, 9, 20, 0.42)");
    expect(standalone.trackBorderColor).toBeUndefined();
    expect(card.trackBorderColor).toBeUndefined();
    expect(standalone.selectedColor).toBe("rgba(129, 140, 248, 0.22)");
    expect(standalone.selectedBorderColor).toBe(glimmer.activeCardSubtleBorder);
    expect(standalone.selectedTopHighlightColor).toBe(glimmer.heroCardTopHighlight);
    expect(standalone.selectedTextColor).toBe("#F5F7FF");
    expect(standalone.mutedColor).toBe("#9BA6C4");
  });

  it("returns borderless soft track and glimmer-depth white thumb for rainy-window in light mode", () => {
    const vars = getMobileThemeVariables("rainy-window", "light");
    const glimmer = getGlimmerDepthTokens("light");
    const standalone = segmentedControlColors(vars, "light", "standalone", "ios", "rainy-window");
    const card = segmentedControlColors(vars, "light", "card", "ios", "rainy-window");

    expect(standalone.trackColor).toBe("rgba(15, 23, 42, 0.065)");
    expect(card.trackColor).toBe("rgba(15, 23, 42, 0.055)");
    expect(standalone.trackBorderColor).toBeUndefined();
    expect(card.trackBorderColor).toBeUndefined();
    expect(standalone.selectedColor).toBe("rgba(255, 255, 255, 0.96)");
    expect(standalone.selectedBorderColor).toBe(glimmer.groupCardSubtleBorder);
    expect(standalone.selectedTopHighlightColor).toBe(glimmer.activeCardTopHighlight);
    expect(standalone.selectedTextColor).toBe("#1E2436");
    expect(standalone.mutedColor).toBe("#646B7D");
  });

  it("omits glimmer border tokens for non-rainy-window themes", () => {
    const vars = getMobileThemeVariables("t3-code", "dark");
    const palette = segmentedControlColors(vars, "dark", "standalone", "ios", "t3-code");

    expect(palette.trackBorderColor).toBeUndefined();
    expect(palette.selectedBorderColor).toBeUndefined();
    expect(palette.selectedTopHighlightColor).toBeUndefined();
    expect(palette.trackColor).toMatch(/^#/);
  });
});
