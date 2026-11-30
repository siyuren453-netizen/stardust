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
    if (dark) {
      return {
        trackColor: card ? "rgba(15, 18, 38, 0.78)" : "rgba(20, 24, 48, 0.74)",
        selectedColor: "rgba(116, 134, 224, 0.34)",
        selectedTextColor: "#F4F2EC",
        mutedColor: "#B5BDD9",
        trackBorderColor: "rgba(170, 184, 232, 0.18)",
        selectedBorderColor: "rgba(186, 200, 255, 0.28)",
      };
    }
    return {
      trackColor: card ? "rgba(232, 224, 212, 0.72)" : "rgba(245, 239, 230, 0.82)",
      selectedColor: "#FFFFFF",
      selectedTextColor: "#26262E",
      mutedColor: "#6F6B66",
      trackBorderColor: "rgba(120, 108, 92, 0.16)",
      selectedBorderColor: "rgba(120, 108, 92, 0.12)",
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
