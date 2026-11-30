import { getGlimmerDepthTokens } from "../../../lib/glimmerDepthSurface";
import {
  flattenThemeColor,
  isDarkThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeId,
  type MobileThemeVariables,
} from "../../../lib/mobileTheme";

function isRainyWindowNavigationColors(
  colors: MobileThemeVariables,
  themeId?: MobileThemeId,
): boolean {
  if (themeId !== undefined) return themeId === "rainy-window";
  const screen = colors["--color-screen"].toLowerCase();
  const primary = colors["--color-primary"].toLowerCase();
  return (
    (screen === "#080e1a" && primary === "#74c2fa") ||
    (screen === "#f6f7f9" && primary === "#0a6c80")
  );
}

// A dark page swallows the native shadow, so the fill alone has to lift the pill off the page
// and off the cards it floats over.
function floatingContainerColor(colors: MobileThemeVariables) {
  const screen = colors["--color-screen"];
  const fill = flattenThemeColor(colors["--color-secondary"], screen);
  if (!isDarkThemeColor(screen)) return fill;
  return themeColorWithContrast(
    fill,
    [screen, flattenThemeColor(colors["--color-grouped-card"], screen)],
    1.25,
  );
}

function rainyWindowWorkspaceNavigationColors(colors: MobileThemeVariables, floating: boolean) {
  const screen = colors["--color-screen"];
  const dark = isDarkThemeColor(screen);
  const tokens = getGlimmerDepthTokens(dark ? "dark" : "light");

  if (dark) {
    const containerColor = floating
      ? themeColorWithContrast(
          tokens.sheet2,
          [screen, flattenThemeColor(colors["--color-grouped-card"], screen)],
          1.25,
        )
      : tokens.bg;
    const indicatorColor = floating
      ? themeColorWithContrast("#274975", containerColor, 1.5)
      : themeColorWithContrast("#1F3B63", containerColor, 1.5);
    return {
      containerColor,
      indicatorColor,
      selectedColor: themeColorWithContrast(tokens.lamp, [indicatorColor, containerColor]),
      unselectedColor: themeColorWithContrast("#8CA2C0", containerColor),
    };
  }

  const containerColor = floating ? tokens.sheet : tokens.bg;
  const indicatorColor = floating ? "#A9D5E1" : "#A5D2DF";
  return {
    containerColor,
    indicatorColor,
    selectedColor: themeColorWithContrast(tokens.lampText, [indicatorColor, containerColor]),
    unselectedColor: themeColorWithContrast("#48565E", containerColor),
  };
}

export function androidWorkspaceNavigationColors(
  colors: MobileThemeVariables,
  rail: boolean,
  floating = false,
  themeId?: MobileThemeId,
) {
  if (isRainyWindowNavigationColors(colors, themeId)) {
    return rainyWindowWorkspaceNavigationColors(colors, floating);
  }
  const screen = colors["--color-screen"];
  const header = flattenThemeColor(colors["--color-header"], screen);
  const containerColor = rail
    ? header
    : floating
      ? floatingContainerColor(colors)
      : flattenThemeColor(themeColorWithAlpha(colors["--color-header-foreground"], 0.05), header);
  // The lifted dark pill already took the secondary fill's place, so its indicator lifts further.
  const indicatorColor = themeColorWithContrast(
    floating && isDarkThemeColor(screen)
      ? containerColor
      : flattenThemeColor(colors["--color-secondary"], containerColor),
    containerColor,
    1.5,
  );
  return {
    containerColor,
    indicatorColor,
    selectedColor: themeColorWithContrast(
      flattenThemeColor(colors["--color-secondary-foreground"], indicatorColor),
      [indicatorColor, containerColor],
    ),
    unselectedColor: floating
      ? themeColorWithContrast(
          flattenThemeColor(colors["--color-secondary-foreground"], containerColor),
          containerColor,
        )
      : flattenThemeColor(colors["--color-header-foreground"], containerColor),
  };
}
