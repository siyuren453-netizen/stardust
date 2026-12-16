import { describe, expect, it } from "vite-plus/test";

import { getMobileThemeVariables } from "../../lib/mobileTheme";
import { getThreadListV2RowAppearance } from "./thread-list-v2-row-appearance";

const darkRainyTheme = getMobileThemeVariables("rainy-window", "dark");
const lightRainyTheme = getMobileThemeVariables("rainy-window", "light");
const darkT3Theme = getMobileThemeVariables("t3-code", "dark");

describe("getThreadListV2RowAppearance", () => {
  it("renders rounded card rows with 16px margins for dark rainy-window matching graphite themes", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "dark",
      variant: "card",
    });

    expect(appearance.swipeContainerStyle).toEqual({
      borderRadius: 22,
      overflow: "hidden",
      marginHorizontal: 16,
      marginBottom: 12,
    });
    expect(appearance.cardStyle.backgroundColor).toBe(darkRainyTheme["--color-card"]);
    expect(appearance.cardStyle.borderRadius).toBe(22);
    expect(appearance.providerIconSurfaceColor).toBe(darkRainyTheme["--color-card"]);
  });

  it("keeps working card rows in dark rainy-window without bright green borders", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "dark",
      isWorking: true,
      variant: "card",
    });

    expect(appearance.cardStyle.backgroundColor).toBe(darkRainyTheme["--color-card"]);
    expect(appearance.cardStyle.borderRadius).toBe(22);
    expect(String(appearance.cardStyle.borderColor ?? "")).not.toContain("52, 211, 153");
    expect(appearance.providerIconSurfaceColor).toBe(darkRainyTheme["--color-card"]);
  });

  it("renders rounded slim card rows with 16px margins in light rainy-window", () => {
    const slimAppearance = getThreadListV2RowAppearance(lightRainyTheme, false, false, {
      themeId: "rainy-window",
      themeAppearance: "light",
      variant: "slim",
    });

    expect(slimAppearance.swipeContainerStyle).toEqual({
      borderRadius: 22,
      overflow: "hidden",
      marginHorizontal: 16,
      marginBottom: 12,
    });
    expect(slimAppearance.style.backgroundColor).toBe(lightRainyTheme["--color-card"]);
    expect(slimAppearance.style.borderRadius).toBe(22);
    expect(slimAppearance.providerIconSurfaceColor).toBe(lightRainyTheme["--color-card"]);
  });

  it("preserves rounded card rows for non-rainy-window themes and sidebar panes", () => {
    const nonRainy = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      themeId: "t3-code",
      themeAppearance: "dark",
      variant: "card",
    });
    expect(nonRainy.swipeContainerStyle).toMatchObject({
      marginHorizontal: 16,
      borderRadius: 22,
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
    expect(sidebar.style.backgroundColor).toBe(darkRainyTheme["--color-drawer"]);
    expect(
      getThreadListV2RowAppearance(darkRainyTheme, true, true, {
        themeId: "rainy-window",
        themeAppearance: "dark",
        variant: "card",
      }).style,
    ).toMatchObject({
      backgroundColor: darkRainyTheme["--color-thread-selected"],
    });

    const lightSidebar = getThreadListV2RowAppearance(lightRainyTheme, true, false, {
      themeId: "rainy-window",
      themeAppearance: "light",
      variant: "card",
    });
    expect(lightSidebar.style.backgroundColor).toBe(lightRainyTheme["--color-drawer"]);
  });

  it("fuses consecutive grouped rows into an inset card with a shared date heading", () => {
    const first = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      themeId: "t3-code",
      themeAppearance: "dark",
      variant: "card",
      groupPosition: "first",
    });
    const middle = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      themeId: "t3-code",
      themeAppearance: "dark",
      variant: "card",
      groupPosition: "middle",
    });
    const last = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      themeId: "t3-code",
      themeAppearance: "dark",
      variant: "card",
      groupPosition: "last",
    });

    expect(first.swipeContainerStyle).toMatchObject({
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      marginBottom: 0,
    });
    expect(first.cardStyle.borderWidth).toBeUndefined();
    expect(middle.cardStyle).toMatchObject({
      borderRadius: 0,
    });
    expect(last.swipeContainerStyle).toMatchObject({
      borderTopLeftRadius: 0,
      borderTopRightRadius: 0,
      borderBottomLeftRadius: 22,
      borderBottomRightRadius: 22,
      marginBottom: 12,
    });
    const withHeading = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      groupPosition: "solo",
      hasHeading: true,
    });
    expect(withHeading.cardStyle).toMatchObject({
      borderTopLeftRadius: 0,
      borderBottomLeftRadius: 22,
    });
  });
});
