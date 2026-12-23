import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { describe, expect, it } from "vite-plus/test";

import { getMobileThemeVariables } from "../../lib/mobileTheme";
import { getThreadListV2RowAppearance } from "./thread-list-v2-row-appearance";

const darkRainyTheme = getMobileThemeVariables("rainy-window", "dark");
const lightRainyTheme = getMobileThemeVariables("rainy-window", "light");
const darkT3Theme = getMobileThemeVariables("t3-code", "dark");

describe("getThreadListV2RowAppearance", () => {
  it("renders rounded card rows with 16px margins for dark rainy-window matching graphite themes", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      glimmerTokens: getGlimmerDepthTokens("dark", darkRainyTheme),
      variant: "card",
    });

    expect(appearance.swipeContainerStyle).toEqual({
      borderRadius: 16,
      overflow: "hidden",
      marginHorizontal: 16,
      marginBottom: 12,
    });
    expect(appearance.cardStyle.backgroundColor).toBe(darkRainyTheme["--color-card"]);
    expect(appearance.cardStyle.borderRadius).toBe(16);
    expect(appearance.providerIconSurfaceColor).toBe(darkRainyTheme["--color-card"]);
  });

  it("keeps working card rows in dark rainy-window without bright green borders", () => {
    const appearance = getThreadListV2RowAppearance(darkRainyTheme, false, false, {
      glimmerTokens: getGlimmerDepthTokens("dark", darkRainyTheme),
      isWorking: true,
      variant: "card",
    });

    expect(appearance.cardStyle.backgroundColor).toBe(darkRainyTheme["--color-card"]);
    expect(appearance.cardStyle.borderRadius).toBe(16);
    expect(String(appearance.cardStyle.borderColor ?? "")).not.toContain("52, 211, 153");
    expect(appearance.providerIconSurfaceColor).toBe(darkRainyTheme["--color-card"]);
  });

  it("renders rounded slim card rows with 16px margins in light rainy-window", () => {
    const slimAppearance = getThreadListV2RowAppearance(lightRainyTheme, false, false, {
      glimmerTokens: getGlimmerDepthTokens("light", lightRainyTheme),
      variant: "slim",
    });

    expect(slimAppearance.swipeContainerStyle).toEqual({
      borderRadius: 16,
      overflow: "hidden",
      marginHorizontal: 16,
      marginBottom: 12,
    });
    expect(slimAppearance.style.backgroundColor).toBe(lightRainyTheme["--color-card"]);
    expect(slimAppearance.style.borderRadius).toBe(16);
    expect(slimAppearance.providerIconSurfaceColor).toBe(lightRainyTheme["--color-card"]);
  });

  it("preserves rounded card rows for non-rainy-window themes and sidebar panes", () => {
    const nonRainy = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      glimmerTokens: getGlimmerDepthTokens("dark", darkT3Theme),
      variant: "card",
    });
    expect(nonRainy.swipeContainerStyle).toMatchObject({
      marginHorizontal: 16,
      borderRadius: 16,
    });
    expect(nonRainy.cardStyle.backgroundColor).toBe(darkT3Theme["--color-card"]);

    const sidebar = getThreadListV2RowAppearance(darkRainyTheme, true, false, {
      glimmerTokens: getGlimmerDepthTokens("dark", darkRainyTheme),
      variant: "card",
    });
    expect(sidebar.swipeContainerStyle).toMatchObject({
      borderRadius: 12,
    });
    expect(sidebar.style.backgroundColor).toBe(darkRainyTheme["--color-drawer"]);
    expect(
      getThreadListV2RowAppearance(darkRainyTheme, true, true, {
        glimmerTokens: getGlimmerDepthTokens("dark", darkRainyTheme),
        variant: "card",
      }).style,
    ).toMatchObject({
      backgroundColor: darkRainyTheme["--color-thread-selected"],
    });

    const lightSidebar = getThreadListV2RowAppearance(lightRainyTheme, true, false, {
      glimmerTokens: getGlimmerDepthTokens("light", lightRainyTheme),
      variant: "card",
    });
    expect(lightSidebar.style.backgroundColor).toBe(lightRainyTheme["--color-drawer"]);
  });

  it("uses the shared active colors for a working sidebar row", () => {
    const glimmerTokens = { ...getGlimmerDepthTokens("dark"), activeCardBg: "#432123" };
    expect(
      getThreadListV2RowAppearance(darkT3Theme, true, false, { isWorking: true, glimmerTokens })
        .style.backgroundColor,
    ).toBe("#432123");
  });

  it("fuses consecutive grouped rows into an inset card with a shared date heading", () => {
    const first = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      glimmerTokens: getGlimmerDepthTokens("dark", darkT3Theme),
      variant: "card",
      groupPosition: "first",
    });
    const middle = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      glimmerTokens: getGlimmerDepthTokens("dark", darkT3Theme),
      variant: "card",
      groupPosition: "middle",
    });
    const last = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      glimmerTokens: getGlimmerDepthTokens("dark", darkT3Theme),
      variant: "card",
      groupPosition: "last",
    });

    expect(first.swipeContainerStyle).toMatchObject({
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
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
      borderBottomLeftRadius: 16,
      borderBottomRightRadius: 16,
      marginBottom: 12,
    });
    const withHeading = getThreadListV2RowAppearance(darkT3Theme, false, false, {
      glimmerTokens: getGlimmerDepthTokens("dark", darkT3Theme),
      groupPosition: "solo",
      hasHeading: true,
    });
    expect(withHeading.cardStyle).toMatchObject({
      borderTopLeftRadius: 0,
      borderBottomLeftRadius: 16,
    });
  });
});
