import { describe, expect, it } from "vite-plus/test";

import { getMobileThemeVariables } from "../../lib/mobileTheme";
import { getThreadListV2RowAppearance } from "./thread-list-v2-row-appearance";

const darkRainyTheme = getMobileThemeVariables("rainy-window", "dark");
const lightRainyTheme = getMobileThemeVariables("rainy-window", "light");

describe("getThreadListV2RowAppearance", () => {
  it("uses 16px horizontal margins, 18px radius, and refined deep-indigo glass for dark rainy-window cards", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "dark",
      variant: "card",
    });

    expect(appearance.swipeContainerStyle).toMatchObject({
      marginHorizontal: 16,
      borderRadius: 18,
    });
    expect(appearance.cardStyle).toMatchObject({
      backgroundColor: "#161A34CC",
      borderColor: "rgba(170, 184, 232, 0.17)",
      borderRadius: 18,
      borderWidth: 1,
    });
    expect(appearance.providerIconSurfaceColor).toBe("#161A34");
  });

  it("softens the working card border and tint in dark rainy-window", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "dark",
      isWorking: true,
      variant: "card",
    });

    expect(appearance.cardStyle).toMatchObject({
      backgroundColor: "#152236D4",
      borderColor: "rgba(52, 211, 153, 0.34)",
      borderRadius: 18,
    });
    expect(appearance.providerIconSurfaceColor).toBe("#152236");
  });

  it("aligns slim rows to the 16px grid and preserves light rainy-window glass", () => {
    const slimAppearance = getThreadListV2RowAppearance(lightRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "light",
      variant: "slim",
    });

    expect(slimAppearance.swipeContainerStyle).toMatchObject({
      marginHorizontal: 16,
      borderRadius: 15,
    });
    expect(slimAppearance.style).toMatchObject({
      backgroundColor: "#FAF7F1B0",
      borderColor: "rgba(120, 108, 92, 0.12)",
      borderRadius: 15,
    });
    expect(slimAppearance.providerIconSurfaceColor).toBe("#FAF7F1");
  });
});
