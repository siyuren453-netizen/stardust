import { describe, expect, it } from "vite-plus/test";

import { getMobileThemeVariables } from "../../lib/mobileTheme";
import { segmentedControlColors } from "./segmentedControlColors";

describe("segmentedControlColors", () => {
  it("returns frosted glass capsule tokens for rainy-window in dark mode", () => {
    const vars = getMobileThemeVariables("rainy-window", "dark");
    const standalone = segmentedControlColors(vars, "dark", "standalone", "ios", "rainy-window");
    const card = segmentedControlColors(vars, "dark", "card", "ios", "rainy-window");

    expect(standalone.trackColor).toBe("rgba(20, 24, 48, 0.74)");
    expect(standalone.selectedColor).toBe("rgba(116, 134, 224, 0.34)");
    expect(standalone.trackBorderColor).toBe("rgba(170, 184, 232, 0.18)");
    expect(standalone.selectedBorderColor).toBe("rgba(186, 200, 255, 0.28)");
    expect(standalone.selectedTextColor).toBe("#F4F2EC");
    expect(card.trackColor).toBe("rgba(15, 18, 38, 0.78)");
  });

  it("returns warm frosted track and clean white thumb for rainy-window in light mode", () => {
    const vars = getMobileThemeVariables("rainy-window", "light");
    const standalone = segmentedControlColors(vars, "light", "standalone", "ios", "rainy-window");
    const card = segmentedControlColors(vars, "light", "card", "ios", "rainy-window");

    expect(standalone.trackColor).toBe("rgba(245, 239, 230, 0.82)");
    expect(standalone.selectedColor).toBe("#FFFFFF");
    expect(standalone.trackBorderColor).toBe("rgba(120, 108, 92, 0.16)");
    expect(standalone.selectedBorderColor).toBe("rgba(120, 108, 92, 0.12)");
    expect(card.trackColor).toBe("rgba(232, 224, 212, 0.72)");
  });

  it("omits glass border tokens for non-rainy-window themes", () => {
    const vars = getMobileThemeVariables("t3-code", "dark");
    const palette = segmentedControlColors(vars, "dark", "standalone", "ios", "t3-code");

    expect(palette.trackBorderColor).toBeUndefined();
    expect(palette.selectedBorderColor).toBeUndefined();
    expect(palette.trackColor).toMatch(/^#/);
  });
});
