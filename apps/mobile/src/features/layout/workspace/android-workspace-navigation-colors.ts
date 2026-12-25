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
import { FLOATING_TABS_SURFACE } from "./floating-workspace-tabs";

// A dark page swallows the native shadow, so the solid Material 3 fill has to lift the pill
// cleanly off both the canvas and grouped cards without fake blur.
function floatingContainerColor(
  colors: MobileThemeVariables,
  preferCardLight = false,
  minDarkContrast = 1.25,
) {
  const screen = colors["--color-screen"];
  const fill = flattenThemeColor(
    preferCardLight ? colors["--color-card"] : colors["--color-secondary"],
    screen,
  );
  if (!isDarkThemeColor(screen)) return fill;
  return themeColorWithContrast(
    fill,
    [screen, flattenThemeColor(colors["--color-grouped-card"], screen)],
    minDarkContrast,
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
  const glimmerDockSurface = dark
    ? themeColorWithContrast(cardSurface, [screen], 1.15)
    : cardSurface;
  const containerColor = isGlimmerTheme
    ? rail
      ? flattenThemeColor(colors["--color-drawer"], screen)
      : floating
        ? floatingContainerColor(colors, true, FLOATING_TABS_SURFACE.minDarkContrast)
        : glimmerDockSurface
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
  const indicatorColor = themeColorWithContrast(
    indicatorBase,
    containerColor,
    isGlimmerTheme ? 1.6 : 1.5,
  );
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
