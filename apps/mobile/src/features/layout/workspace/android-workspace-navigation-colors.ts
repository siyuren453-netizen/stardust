import { isGlimmerPalette } from "../../../lib/glimmerPalettes";
import {
  flattenThemeColor,
  isDarkThemeColor,
  isDesktopSkinMobileThemeId,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeId,
  type MobileThemeVariables,
} from "../../../lib/mobileTheme";

// A dark page swallows the native shadow, so the fill alone has to lift the pill off the page
// and off the cards it floats over.
function floatingContainerColor(colors: MobileThemeVariables, preferCardLight = false) {
  const screen = colors["--color-screen"];
  const fill = flattenThemeColor(
    preferCardLight ? colors["--color-card"] : colors["--color-secondary"],
    screen,
  );
  if (!isDarkThemeColor(screen)) return fill;
  return themeColorWithContrast(
    fill,
    [screen, flattenThemeColor(colors["--color-grouped-card"], screen)],
    1.25,
  );
}

export function androidWorkspaceNavigationColors(
  colors: MobileThemeVariables,
  rail: boolean,
  floating = false,
  themeId?: MobileThemeId,
) {
  const screen = colors["--color-screen"];
  const dark = isDarkThemeColor(screen);
  const isGlimmerTheme =
    themeId !== undefined && (isGlimmerPalette(themeId) || isDesktopSkinMobileThemeId(themeId));
  const header = flattenThemeColor(colors["--color-header"], screen);
  const cardSurface = flattenThemeColor(colors["--color-card"], screen);
  const containerColor = isGlimmerTheme
    ? rail
      ? flattenThemeColor(colors["--color-drawer"], screen)
      : floating
        ? floatingContainerColor(colors, true)
        : cardSurface
    : rail
      ? header
      : floating
        ? floatingContainerColor(colors)
        : flattenThemeColor(themeColorWithAlpha(colors["--color-header-foreground"], 0.05), header);
  // The lifted dark pill already took the secondary fill's place, so its indicator lifts further.
  const indicatorBase =
    floating && dark
      ? containerColor
      : flattenThemeColor(colors["--color-thread-selected"], containerColor);
  const indicatorColor = themeColorWithContrast(indicatorBase, containerColor, 1.5);
  return {
    containerColor,
    indicatorColor,
    selectedColor: themeColorWithContrast(
      flattenThemeColor(colors["--color-primary-text"], indicatorColor),
      [indicatorColor, containerColor],
    ),
    unselectedColor: isGlimmerTheme
      ? themeColorWithContrast(
          flattenThemeColor(colors["--color-foreground-muted"], containerColor),
          containerColor,
        )
      : floating
        ? themeColorWithContrast(
            flattenThemeColor(colors["--color-secondary-foreground"], containerColor),
            containerColor,
          )
        : flattenThemeColor(colors["--color-header-foreground"], containerColor),
  };
}
