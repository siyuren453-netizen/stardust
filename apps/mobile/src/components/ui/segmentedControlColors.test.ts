import { describe, expect, it } from "vite-plus/test";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { getMobileThemeVariables } from "../../lib/mobileTheme";
import { segmentedControlColors } from "./segmentedControlColors";

describe("segmentedControlColors", () => {
  it("returns borderless capsule track and thumb tokens for rainy-window in dark mode", () => {
    const vars = getMobileThemeVariables("rainy-window", "dark");
    const glimmer = getGlimmerDepthTokens("dark");
    const standalone = segmentedControlColors(vars, "dark", "standalone", "ios", "rainy-window");
    const card = segmentedControlColors(vars, "dark", "card", "ios", "rainy-window");

    expect(standalone.trackColor).toBe(glimmer.seg);
    expect(card.trackColor).toBe(glimmer.seg);
    expect(standalone.selectedColor).toBe(glimmer.segOn);
    expect(standalone.selectedTextColor).toBe(glimmer.accentText);
    expect(standalone.mutedColor).toBe(glimmer.t2);
    expect(standalone.trackBorderColor).toBeUndefined();
    expect(card.trackBorderColor).toBeUndefined();
    expect(standalone.selectedBorderColor).toBeUndefined();
    expect(standalone.selectedTopHighlightColor).toBeUndefined();
  });

  it("returns borderless capsule track and white thumb tokens for rainy-window in light mode", () => {
    const vars = getMobileThemeVariables("rainy-window", "light");
    const glimmer = getGlimmerDepthTokens("light");
    const standalone = segmentedControlColors(vars, "light", "standalone", "ios", "rainy-window");
    const card = segmentedControlColors(vars, "light", "card", "ios", "rainy-window");

    expect(standalone.trackColor).toBe(glimmer.seg);
    expect(card.trackColor).toBe(glimmer.seg);
    expect(standalone.selectedColor).toBe(glimmer.segOn);
    expect(standalone.selectedTextColor).toBe(glimmer.accentText);
    expect(standalone.mutedColor).toBe(glimmer.t2);
    expect(standalone.trackBorderColor).toBeUndefined();
    expect(card.trackBorderColor).toBeUndefined();
    expect(standalone.selectedBorderColor).toBeUndefined();
    expect(standalone.selectedTopHighlightColor).toBeUndefined();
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
