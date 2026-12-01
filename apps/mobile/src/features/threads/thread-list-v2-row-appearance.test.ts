import { describe, expect, it } from "vite-plus/test";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { getMobileThemeVariables } from "../../lib/mobileTheme";
import { getThreadListV2RowAppearance } from "./thread-list-v2-row-appearance";

const darkRainyTheme = getMobileThemeVariables("rainy-window", "dark");
const lightRainyTheme = getMobileThemeVariables("rainy-window", "light");
const darkT3Theme = getMobileThemeVariables("t3-code", "dark");

describe("getThreadListV2RowAppearance", () => {
  it("renders flat cardless transparent rows with zero margin and radius for dark rainy-window", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "dark",
      variant: "card",
    });

    expect(appearance.swipeContainerStyle).toEqual({
      borderRadius: 0,
      overflow: "hidden",
      marginHorizontal: 0,
      marginVertical: 0,
    });
    expect(appearance.cardStyle).toEqual({
      backgroundColor: "transparent",
      borderWidth: 0,
      borderRadius: 0,
    });
    expect(appearance.providerIconSurfaceColor).toBe(getGlimmerDepthTokens("dark").bg);
  });

  it("keeps working rows cardless in dark rainy-window without bright green borders", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "dark",
      isWorking: true,
      variant: "card",
    });

    expect(appearance.cardStyle).toEqual({
      backgroundColor: "transparent",
      borderWidth: 0,
      borderRadius: 0,
    });
    expect(String(appearance.cardStyle.borderColor ?? "")).not.toContain("52, 211, 153");
    expect(appearance.providerIconSurfaceColor).toBe(getGlimmerDepthTokens("dark").bg);
  });

  it("renders flat cardless transparent slim rows in light rainy-window", () => {
    const slimAppearance = getThreadListV2RowAppearance(lightRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "light",
      variant: "slim",
    });

    expect(slimAppearance.swipeContainerStyle).toEqual({
      borderRadius: 0,
      overflow: "hidden",
      marginHorizontal: 0,
      marginVertical: 0,
    });
    expect(slimAppearance.style).toEqual({
      backgroundColor: "transparent",
      borderWidth: 0,
      borderRadius: 0,
    });
    expect(slimAppearance.providerIconSurfaceColor).toBe(getGlimmerDepthTokens("light").bg);
  });

  it("preserves rounded card rows for non-rainy-window themes and sidebar panes", () => {
    const nonRainy = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      themeId: "t3-code",
      themeAppearance: "dark",
      variant: "card",
    });
    expect(nonRainy.swipeContainerStyle).toMatchObject({
      marginHorizontal: 16,
      borderRadius: 18,
    });
    expect(nonRainy.cardStyle.backgroundColor).toBe(darkT3Theme["--color-card"]);

    const sidebar = getThreadListV2RowAppearance(darkRainyTheme, true, false, {
      themeId: "rainy-window",
      themeAppearance: "dark",
      variant: "card",
    });
    expect(sidebar.swipeContainerStyle).toMatchObject({
      borderRadius: 12,
    });
    expect(sidebar.style.backgroundColor).toBe("transparent");
    expect(
      getThreadListV2RowAppearance(darkRainyTheme, true, true, {
        themeId: "rainy-window",
        themeAppearance: "dark",
        variant: "card",
      }).style,
    ).toMatchObject({
      backgroundColor: "#1D2028",
      borderColor: "rgba(255, 255, 255, 0.075)",
    });

    const lightSidebar = getThreadListV2RowAppearance(lightRainyTheme, true, false, {
      themeId: "rainy-window",
      themeAppearance: "light",
      variant: "card",
    });
    expect(lightSidebar.style.backgroundColor).toBe(lightRainyTheme["--color-drawer"]);
  });
});
