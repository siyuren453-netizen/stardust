import { describe, expect, it } from "vite-plus/test";

import { getGlimmerDepthCardStyle } from "../../lib/glimmerDepthSurface";
import { getMobileThemeVariables } from "../../lib/mobileTheme";
import { getThreadListV2RowAppearance } from "./thread-list-v2-row-appearance";

const darkRainyTheme = getMobileThemeVariables("rainy-window", "dark");
const lightRainyTheme = getMobileThemeVariables("rainy-window", "light");

describe("getThreadListV2RowAppearance", () => {
  it("uses glimmer depth group surface with top highlight for idle dark rainy-window cards", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "dark",
      variant: "card",
    });

    expect(appearance.swipeContainerStyle).toMatchObject({
      marginHorizontal: 16,
      borderRadius: 18,
    });
    expect(appearance.cardStyle).toEqual(getGlimmerDepthCardStyle("dark", "group", 18));
    expect(appearance.providerIconSurfaceColor).toBe("#181B2B");
  });

  it("elevates working cards with glimmer depth active surface instead of bright green borders", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "dark",
      isWorking: true,
      variant: "card",
    });

    expect(appearance.cardStyle).toEqual(getGlimmerDepthCardStyle("dark", "active", 18));
    expect(String(appearance.cardStyle.borderColor)).not.toContain("52, 211, 153");
    expect(appearance.providerIconSurfaceColor).toBe("#202334");
  });

  it("aligns slim rows to the 16px grid with glimmer depth group surface in light rainy-window", () => {
    const slimAppearance = getThreadListV2RowAppearance(lightRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "light",
      variant: "slim",
    });

    expect(slimAppearance.swipeContainerStyle).toMatchObject({
      marginHorizontal: 16,
      borderRadius: 15,
    });
    expect(slimAppearance.style).toEqual(getGlimmerDepthCardStyle("light", "group", 15));
    expect(slimAppearance.providerIconSurfaceColor).toBe("#F9F7F2");
  });
});
