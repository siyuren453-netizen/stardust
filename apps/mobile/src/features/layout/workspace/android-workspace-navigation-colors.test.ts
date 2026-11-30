import { describe, expect, it } from "vite-plus/test";
import { Hct, SchemeTonalSpot, argbFromHex, hexFromArgb } from "@material/material-color-utilities";

import { MOBILE_THEME_IDS } from "../../../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../../../lib/mobileThemeVariables";
import { materialYouPaletteToMobileThemeVariables } from "../../../lib/materialYouTheme.android";
import type { MaterialYouPalette } from "../../../lib/materialYouPalette";
import { androidWorkspaceNavigationColors } from "./android-workspace-navigation-colors";

function luminance(hex: string) {
  const channels = hex
    .slice(1, 7)
    .match(/.{2}/g)!
    .map((channel) => Number.parseInt(channel, 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(first: string, second: string) {
  const firstLuminance = luminance(first);
  const secondLuminance = luminance(second);
  return (
    (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05)
  );
}

function expectVisibleSelection(colors: ReturnType<typeof androidWorkspaceNavigationColors>) {
  expect(contrast(colors.indicatorColor, colors.containerColor)).toBeGreaterThanOrEqual(1.5);
  for (const surface of [colors.containerColor, colors.indicatorColor]) {
    expect(contrast(colors.selectedColor, surface)).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(colors.unselectedColor, colors.containerColor)).toBeGreaterThanOrEqual(4.5);
}

describe("Android workspace navigation colors", () => {
  it.each(MOBILE_THEME_IDS)("keeps %s selection visible in every navigation layout", (themeId) => {
    for (const appearance of ["light", "dark"] as const) {
      const variables = getMobileThemeRuntimeVariables(themeId, appearance, "android");
      const snapshot = { ...variables };
      for (const [rail, floating] of [
        [false, false],
        [true, false],
        [false, true],
      ] as const) {
        expectVisibleSelection(androidWorkspaceNavigationColors(variables, rail, floating));
      }
      if (appearance === "dark") {
        const pill = androidWorkspaceNavigationColors(variables, false, true).containerColor;
        for (const surface of ["--color-screen", "--color-grouped-card"] as const) {
          expect(contrast(pill, variables[surface]), surface).toBeGreaterThanOrEqual(1.25);
        }
      }
      expect(variables).toEqual(snapshot);
    }
  });

  it("aligns rainy-window navigation bar surfaces to #080E1A (night sky) / #F6F7F9 (teal) with visible selection", () => {
    const darkVars = getMobileThemeRuntimeVariables("rainy-window", "dark", "android");
    const darkBar = androidWorkspaceNavigationColors(darkVars, false, false, "rainy-window");
    const darkRail = androidWorkspaceNavigationColors(darkVars, true, false, "rainy-window");
    const darkFloating = androidWorkspaceNavigationColors(darkVars, false, true, "rainy-window");

    expect(darkBar.containerColor).toBe("#080E1A");
    expect(darkRail.containerColor).toBe("#080E1A");
    expect(darkBar.indicatorColor).toBe("#1F3B63");
    expect(darkBar.selectedColor).toBe("#C9F3FA");
    expect(darkFloating.selectedColor).toBe("#C9F3FA");
    expectVisibleSelection(darkBar);
    expectVisibleSelection(darkRail);
    expectVisibleSelection(darkFloating);

    const lightVars = getMobileThemeRuntimeVariables("rainy-window", "light", "android");
    const lightBar = androidWorkspaceNavigationColors(lightVars, false, false, "rainy-window");
    const lightRail = androidWorkspaceNavigationColors(lightVars, true, false, "rainy-window");
    const lightFloating = androidWorkspaceNavigationColors(lightVars, false, true, "rainy-window");

    expect(lightBar.containerColor).toBe("#F6F7F9");
    expect(lightRail.containerColor).toBe("#F6F7F9");
    expect(lightFloating.containerColor).toBe("#FFFFFF");
    expect(lightBar.indicatorColor).toBe("#A5D2DF");
    expect(lightFloating.indicatorColor).toBe("#A9D5E1");
    expectVisibleSelection(lightBar);
    expectVisibleSelection(lightRail);
    expectVisibleSelection(lightFloating);
  });

  it.each(["#6750a4", "#9c4146"])(
    "keeps Material You selection visible for system seed %s",
    (seed) => {
      for (const appearance of ["light", "dark"] as const) {
        const scheme = new SchemeTonalSpot(
          Hct.fromInt(argbFromHex(seed)),
          appearance === "dark",
          0,
        );
        const roles = [
          "primary",
          "onPrimary",
          "primaryContainer",
          "onPrimaryContainer",
          "inversePrimary",
          "secondaryContainer",
          "onSecondaryContainer",
          "tertiary",
          "tertiaryContainer",
          "onTertiaryContainer",
          "surface",
          "onSurface",
          "onSurfaceVariant",
          "surfaceContainer",
          "surfaceContainerHigh",
          "surfaceContainerHighest",
          "surfaceContainerLow",
          "surfaceContainerLowest",
          "errorContainer",
          "onErrorContainer",
          "outline",
          "outlineVariant",
          "scrim",
        ] as const satisfies ReadonlyArray<keyof MaterialYouPalette>;
        const palette = Object.fromEntries(
          roles.map((role) => [role, `${hexFromArgb(scheme[role])}ff`]),
        ) as Record<(typeof roles)[number], string>;
        const variables = materialYouPaletteToMobileThemeVariables(
          palette,
          appearance,
          getMobileThemeRuntimeVariables("material-you", appearance, "android"),
        );
        for (const [rail, floating] of [
          [false, false],
          [true, false],
          [false, true],
        ] as const) {
          expectVisibleSelection(androidWorkspaceNavigationColors(variables, rail, floating));
        }
      }
    },
  );
});
