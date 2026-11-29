import { describe, expect, it } from "vite-plus/test";

import {
  createMobileThemeRuntimeOperations,
  getMobileUniwindThemeName,
  type MobileThemeRuntimeState,
} from "./mobileThemeRuntime";

const initialState: MobileThemeRuntimeState = {
  baseFontSize: 16,
  themeAppearance: "light",
  themeMode: "system",
};

describe("mobileThemeRuntime", () => {
  it("lets system appearance changes flow through the root ScopedTheme only", () => {
    const operations = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      themeAppearance: "dark",
    });

    expect(operations).toEqual([]);
  });

  it("maps rainy-window default and named mobile themes to their Uniwind variants", () => {
    expect(getMobileUniwindThemeName("rainy-window", "light")).toBe("light");
    expect(getMobileUniwindThemeName("rainy-window", "dark")).toBe("dark");
    expect(getMobileUniwindThemeName("material-you", "dark")).toBe("dark");
    expect(getMobileUniwindThemeName("t3-code", "light")).toBe("t3-code-light");
    expect(getMobileUniwindThemeName("grove", "dark")).toBe("grove-dark");
  });
});
