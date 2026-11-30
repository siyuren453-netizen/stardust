import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import {
  flattenThemeColor,
  themeColorContrastRatio,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";
import type { SegmentedControlProps } from "./SegmentedControl.types";

export interface SegmentedControlPalette {
  readonly trackColor: string;
  readonly selectedColor: string;
  readonly selectedTextColor: string;
  readonly mutedColor: string;
  readonly trackBorderColor?: string;
  readonly selectedBorderColor?: string;
  readonly selectedTopHighlightColor?: string;
}

export function segmentedControlColors(
  colors: MobileThemeVariables,
  appearance: MobileThemeAppearance,
  variant: SegmentedControlProps<string>["variant"],
  platform: string,
  themeId: MobileThemeId,
): SegmentedControlPalette {
  const dark = appearance === "dark";
  const card = variant === "card";
  if (themeId === "rainy-window") {
    const glimmer = getGlimmerDepthTokens(appearance);
    return {
      trackColor: glimmer.seg,
      selectedColor: glimmer.segOn,
      selectedTextColor: glimmer.t1,
      mutedColor: glimmer.t2,
    };
  }
  const accent =
    colors[themeId === "material-you" ? "--color-primary" : "--color-prominent-action"];
  const trackColor = card
    ? dark
      ? colors["--color-screen"]
      : flattenThemeColor(
          themeColorWithAlpha(colors["--color-foreground"], 0.07),
          colors["--color-grouped-card"],
        )
    : flattenThemeColor(themeColorWithAlpha(accent, dark ? 0.1 : 0.07), colors["--color-screen"]);
  let selectedColor = colors["--color-secondary"];
  if (card && !dark) selectedColor = colors["--color-screen"];
  if (dark && (!card || themeId === "t3-code")) {
    selectedColor = flattenThemeColor(themeColorWithAlpha(accent, 0.32), colors["--color-screen"]);
  }
  let selectedTextColor =
    colors[!card && dark ? "--color-foreground" : "--color-secondary-foreground"];
  if (!card && !dark && platform === "android") {
    const selection = colors["--color-thread-selected"];
    if (
      themeColorContrastRatio(selection, trackColor) >
      themeColorContrastRatio(selectedColor, trackColor)
    ) {
      selectedColor = selection;
      selectedTextColor = colors["--color-thread-selected-foreground"];
    }
  }
  return {
    trackColor,
    selectedColor,
    selectedTextColor: themeColorWithContrast(selectedTextColor, selectedColor),
    mutedColor: themeColorWithContrast(
      colors["--color-foreground-muted"],
      trackColor,
      dark && !card ? 7 : 4.5,
    ),
  };
}
